import path from 'node:path';
import { isBuiltin, SourceMap, type SourceMapPayload } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { experiments } from '@rspack/core';
import { readSourceMap } from './bundleSnapshot';
import { color } from '../../helpers';
import { compileModule } from './esmRunnerTransform';
import type { BundleReader } from './type';

type Namespace = Record<PropertyKey, unknown>;

type ModuleNode = {
  ambiguousExports?: Set<string>;
  exports: Namespace;
  id: string;
  evaluation?: Promise<void>;
  waitingFor?: ModuleNode;
  cycle?: Set<ModuleNode>;
};

// Static imports execute one at a time. Follow only the current wait chain,
// since two concurrent imports can enter the same cycle from different roots.
const closesCycle = (importer: ModuleNode, target: ModuleNode): boolean => {
  if (importer === target) {
    return true;
  }
  let end = target;
  while (end.waitingFor) {
    end = end.waitingFor;
  }
  if (end !== importer) {
    return false;
  }

  // A back edge can join overlapping cycles entered from different roots.
  const cycle = target.cycle ?? new Set<ModuleNode>();
  for (
    let node: ModuleNode | undefined = target;
    node;
    node = node.waitingFor
  ) {
    if (node.cycle === cycle) {
      continue;
    }
    for (const member of node.cycle ?? [node]) {
      member.cycle = cycle;
      cycle.add(member);
    }
  }
  return true;
};

const waitForModule = async (
  target: ModuleNode,
  importer?: ModuleNode,
): Promise<void> => {
  if (!importer) {
    return target.evaluation;
  }
  if (closesCycle(importer, target)) {
    return;
  }
  importer.waitingFor = target;
  try {
    await target.evaluation;
  } finally {
    importer.waitingFor = undefined;
  }
};

const throwUnsupportedImportMetaMethod = (method: string): never => {
  throw new Error(
    `${color.dim('[rsbuild:runner]')} import.meta.${method}() is not supported.`,
  );
};

const createImportMeta = (moduleId: string) => ({
  dirname: path.dirname(moduleId),
  filename: moduleId,
  glob: () => throwUnsupportedImportMetaMethod('glob'),
  resolve: () => throwUnsupportedImportMetaMethod('resolve'),
  url: pathToFileURL(moduleId).href,
});

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const mapErrorStack = (
  error: unknown,
  payload: SourceMapPayload,
  moduleId: string,
): void => {
  if (
    // A VM context can lack a stack formatter even with source maps disabled.
    (process.sourceMapsEnabled && Error.prepareStackTrace === undefined) ||
    !(error instanceof Error) ||
    !error.stack
  ) {
    return;
  }
  const moduleFrame = new RegExp(
    `${escapeRegExp(moduleId)}:(\\d+):(\\d+)`,
    'g',
  );
  try {
    const sourceMap = new SourceMap(payload);
    error.stack = error.stack.replace(moduleFrame, (frame, line, column) => {
      const origin = sourceMap.findOrigin(Number(line), Number(column));
      if (!('fileName' in origin)) {
        return frame;
      }
      return `${origin.fileName}:${origin.lineNumber}:${origin.columnNumber}`;
    });
  } catch {
    // A malformed source map must not mask the original exception.
  }
};

const createNamespace = (): Namespace => {
  const namespace = Object.create(null) as Namespace;
  Object.defineProperty(namespace, Symbol.toStringTag, {
    configurable: false,
    enumerable: false,
    value: 'Module',
  });
  return namespace;
};

const validateImports = (
  namespace: Namespace,
  specifier: string,
  importedNames?: string[],
  ambiguousExports?: ReadonlySet<string>,
): void => {
  if (!importedNames?.length) {
    return;
  }
  const missing = importedNames.findLast((name) => !(name in namespace));
  if (missing !== undefined) {
    if (ambiguousExports?.has(missing)) {
      throw new SyntaxError(
        `${color.dim('[rsbuild:runner]')} The requested module '${specifier}' contains conflicting star exports for name '${missing}'`,
      );
    }
    throw new SyntaxError(
      `${color.dim('[rsbuild:runner]')} The requested module '${specifier}' does not provide an export named '${missing}'`,
    );
  }
};

export class TransformedEsmRunner {
  readonly #modules = new Map<string, ModuleNode>();
  #resolver?: InstanceType<typeof experiments.resolver.ResolverFactory>;

  constructor(private readonly options: BundleReader & { dist: string }) {}

  async run(file: string): Promise<unknown> {
    const { dist, isOutputFile } = this.options;
    const id = path.resolve(dist, file.split('?', 1)[0]);
    const relative = path.relative(dist, id);
    if (
      !relative ||
      path.isAbsolute(relative) ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`)
    ) {
      throw new Error(
        `${color.dim('[rsbuild:runner]')} Bundle module is outside the output root: ${file}`,
      );
    }
    if (!isOutputFile(id)) {
      throw new Error(
        `${color.dim('[rsbuild:runner]')} Unknown bundle module ${id}`,
      );
    }
    const namespace = await this.#evaluateModule(this.#getModule(id));
    const defaultValue = namespace.default;
    return defaultValue instanceof Promise ? defaultValue : namespace;
  }

  #getModule(moduleId: string): ModuleNode {
    const existing = this.#modules.get(moduleId);
    if (existing) {
      return existing;
    }

    const moduleNode: ModuleNode = {
      exports: createNamespace(),
      id: moduleId,
    };
    this.#modules.set(moduleId, moduleNode);
    return moduleNode;
  }

  async #evaluateModule(
    moduleNode: ModuleNode,
    importer?: ModuleNode,
  ): Promise<Namespace> {
    moduleNode.evaluation ??= this.#executeModule(moduleNode).catch((error) => {
      // Invalidate the whole failed cycle without evicting a newer retry.
      for (const member of moduleNode.cycle ?? [moduleNode]) {
        if (this.#modules.get(member.id) === member) {
          this.#modules.delete(member.id);
        }
      }
      throw error;
    });

    await waitForModule(moduleNode, importer);
    // Only members of a cycle may see its partially initialized exports.
    // A concurrent import can merge cycles while we are awaiting a member.
    while (moduleNode.cycle) {
      const cycle = moduleNode.cycle;
      for (const member of cycle) {
        if (importer?.cycle === moduleNode.cycle) {
          return moduleNode.exports;
        }
        if (member !== moduleNode) {
          await waitForModule(member, importer);
        }
      }
      // Release completed cycles so subsequent imports only await this module.
      if (moduleNode.cycle === cycle) {
        for (const member of cycle) {
          member.cycle = undefined;
        }
      }
    }
    return moduleNode.exports;
  }

  async #executeModule(moduleNode: ModuleNode): Promise<void> {
    const { id } = moduleNode;
    const { readFileSync } = this.options;
    const source = readFileSync(id);
    const { execute, sourceMap } = await compileModule(
      id,
      source,
      readSourceMap(id, source, readFileSync),
    );

    const exportName = (name: string, getter: () => unknown): void => {
      Object.defineProperty(moduleNode.exports, name, {
        configurable: true,
        enumerable: true,
        get: getter,
      });
    };
    // Local namespaces exist before their evaluation finishes. Re-exports in
    // a cycle must not read the generated await binding while it is in its TDZ.
    const exportFrom = (
      name: string,
      specifier: string,
      getExternal: () => Namespace,
      imported?: string,
    ) => {
      const target = this.#resolveBundleModuleId(specifier, id);
      const local = target ? this.#getModule(target).exports : undefined;
      exportName(name, () => {
        const namespace = local ?? getExternal();
        return imported === undefined ? namespace : namespace[imported];
      });
    };
    let starExportSources: Map<string, Namespace> | undefined;
    const exportAll = (namespace: Namespace): void => {
      starExportSources ??= new Map();
      for (const name of Object.keys(namespace)) {
        if (
          name === 'default' ||
          name === '__esModule' ||
          moduleNode.ambiguousExports?.has(name)
        ) {
          continue;
        }
        const existingSource = starExportSources.get(name);
        if (existingSource) {
          if (existingSource !== namespace) {
            starExportSources.delete(name);
            (moduleNode.ambiguousExports ??= new Set()).add(name);
            delete moduleNode.exports[name];
          }
          continue;
        }
        // All explicit getters are registered before the first star export.
        if (Object.hasOwn(moduleNode.exports, name)) {
          continue;
        }
        starExportSources.set(name, namespace);
        exportName(name, () => namespace[name]);
      }
    };
    const staticImport = (specifier: string, importedNames: string[]) =>
      this.#import(specifier, moduleNode, importedNames);
    const dynamicImport = (specifier: string) =>
      this.#import(specifier, moduleNode);

    try {
      await execute({
        staticImport,
        dynamicImport,
        exportAll,
        exportFrom,
        exportName,
        meta: createImportMeta(id),
      });
    } catch (error) {
      mapErrorStack(error, sourceMap as SourceMapPayload, id);
      throw error;
    }
  }

  async #import(
    specifier: string,
    importer: ModuleNode,
    importedNames?: string[],
  ): Promise<Namespace> {
    if (typeof specifier !== 'string') {
      throw new TypeError(
        `${color.dim('[rsbuild:runner]')} Module specifier must be a string`,
      );
    }

    const bundleModuleId = this.#resolveBundleModuleId(specifier, importer.id);
    if (bundleModuleId) {
      const dependency = this.#getModule(bundleModuleId);
      // Dynamic imports start an independent request and may outlive the importer.
      const namespace = await this.#evaluateModule(
        dependency,
        importedNames !== undefined ? importer : undefined,
      );
      validateImports(
        namespace,
        specifier,
        importedNames,
        dependency.ambiguousExports,
      );
      return namespace;
    }

    const namespace: Namespace = await import(
      this.#resolveExternalModuleId(specifier, importer.id)
    );
    validateImports(namespace, specifier, importedNames);
    return namespace;
  }

  #resolveBundleModuleId(
    specifier: string,
    importer: string,
  ): string | undefined {
    const request = specifier.split(/[?#]/, 1)[0].replaceAll('\\', '/');
    const resolved = request.startsWith('file:')
      ? fileURLToPath(request)
      : path.resolve(
          request.startsWith('.') ? path.dirname(importer) : this.options.dist,
          request,
        );
    return this.options.isOutputFile(resolved) ? resolved : undefined;
  }

  #resolveExternalModuleId(specifier: string, importer: string): string {
    if (isBuiltin(specifier)) {
      return specifier;
    }
    if (path.isAbsolute(specifier)) {
      return pathToFileURL(specifier).href;
    }
    if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(specifier)) {
      return specifier;
    }

    this.#resolver ??= new experiments.resolver.ResolverFactory({
      conditionNames: ['node', 'import', 'default'],
      mainFields: ['module', 'main'],
    });
    const result = this.#resolver.sync(path.dirname(importer), specifier);
    if (!result.path) {
      throw new Error(
        `${color.dim('[rsbuild:runner]')} Cannot resolve external module '${specifier}' imported from ${importer}: ${result.error}`,
      );
    }
    return pathToFileURL(result.path).href;
  }
}
