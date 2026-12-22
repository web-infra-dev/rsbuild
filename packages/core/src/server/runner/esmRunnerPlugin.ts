import {
  type AstNode,
  type JsOutput,
  type JsPlugin,
  type ModuleExportName,
  type Node,
  type Pattern,
  type Program,
  type Scope,
  type Statement,
  transformSync,
} from '@swc-next/core';

const exportName = (node: ModuleExportName): string =>
  node.type === 'Identifier' ? node.name : node.value;

const identifier = (name: string) => ({ type: 'Identifier', name }) as const;
const literal = <T extends string | number>(value: T) =>
  ({ type: 'Literal', value, raw: JSON.stringify(value) }) as const;
const declare = (name: string, init: AstNode): AstNode => ({
  type: 'VariableDeclaration',
  kind: 'const',
  declarations: [{ type: 'VariableDeclarator', id: identifier(name), init }],
});
const statement = (expression: AstNode): AstNode => ({
  type: 'ExpressionStatement',
  expression,
});
const member = (namespace: string, name: string) => ({
  type: 'MemberExpression' as const,
  object: identifier(namespace),
  property: literal(name),
  computed: true,
  optional: false,
});

const call = (
  runtime: string,
  method:
    | 'staticImport'
    | 'dynamicImport'
    | 'exportName'
    | 'exportAll'
    | 'exportFrom',
  ...args: AstNode[]
): AstNode => ({
  type: 'CallExpression',
  callee: member(runtime, method),
  arguments: args,
  optional: false,
});

type ImportBinding = {
  source: AstNode;
  namespace: string;
  name?: string;
};

const lowerModule = (
  program: Program,
  moduleScope: Scope,
  references: Map<Node, AstNode>,
) => {
  const runtime = moduleScope.generateUid('rsbuild_runtime');
  const requests: AstNode[] = [];
  const imports = new Map<string, ImportBinding>();
  const exports = new Map<string, string | ImportBinding>();
  // Only binding positions declare exports. Computed keys and defaults are reads.
  const exportPattern = (pattern: Pattern): void => {
    switch (pattern.type) {
      case 'Identifier':
        exports.set(pattern.name, pattern.name);
        break;
      case 'AssignmentPattern':
        exportPattern(pattern.left);
        break;
      case 'RestElement':
        exportPattern(pattern.argument);
        break;
      case 'ArrayPattern':
        for (const element of pattern.elements) {
          if (element) exportPattern(element);
        }
        break;
      case 'ObjectPattern':
        for (const property of pattern.properties) {
          exportPattern(
            property.type === 'Property' ? property.value : property,
          );
        }
        break;
    }
  };

  const body: AstNode[] = [];
  const request = (source: AstNode, names: string[] = []) => {
    const namespace = moduleScope.generateUid('rsbuild_import_namespace');
    requests.push(
      declare(namespace, {
        type: 'AwaitExpression',
        argument: call(runtime, 'staticImport', source, {
          type: 'ArrayExpression',
          elements: names.map(literal),
        }),
      }),
    );
    return namespace;
  };

  for (const node of program.body) {
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportNamedDeclaration' ||
        node.type === 'ExportAllDeclaration') &&
      node.attributes.length
    ) {
      throw new Error('Import attributes are not supported');
    }
    switch (node.type) {
      case 'ImportDeclaration': {
        if (node.phase) {
          throw new Error('Import source/defer phases are not supported');
        }
        const names = node.specifiers.map((specifier) =>
          specifier.type === 'ImportNamespaceSpecifier'
            ? undefined
            : specifier.type === 'ImportDefaultSpecifier'
              ? 'default'
              : exportName(specifier.imported),
        );
        const namespace = request(
          node.source,
          names.filter((name) => name !== undefined),
        );
        for (const [i, specifier] of node.specifiers.entries()) {
          const name = names[i];
          const local = specifier.local.name;
          const value =
            name === undefined
              ? identifier(namespace)
              : member(namespace, name);
          imports.set(local, { source: node.source, namespace, name });
          // Keep the original reference nodes before removing the import.
          const binding = moduleScope.getOwnBinding(local)!;
          for (const reference of binding.references) {
            if (reference.isWrite) {
              throw new SyntaxError(`Cannot assign to import '${local}'`);
            }
            references.set(reference.node!, value);
          }
        }
        break;
      }
      case 'ExportAllDeclaration': {
        const namespace = request(node.source);
        if (node.exported) {
          exports.set(exportName(node.exported), {
            source: node.source,
            namespace,
          });
        } else {
          requests.push(
            statement(call(runtime, 'exportAll', identifier(namespace))),
          );
        }
        break;
      }
      case 'ExportNamedDeclaration': {
        if (node.declaration) {
          const declaration = node.declaration;
          if (declaration.type === 'VariableDeclaration') {
            for (const { id } of declaration.declarations) {
              exportPattern(id);
            }
          } else if (
            (declaration.type === 'FunctionDeclaration' ||
              declaration.type === 'ClassDeclaration') &&
            declaration.id
          ) {
            exports.set(declaration.id.name, declaration.id.name);
          }
          body.push(declaration);
        } else {
          const namespace = node.source
            ? request(
                node.source,
                node.specifiers.map((specifier) => exportName(specifier.local)),
              )
            : undefined;
          for (const specifier of node.specifiers) {
            const local = exportName(specifier.local);
            exports.set(
              exportName(specifier.exported),
              namespace && node.source
                ? { source: node.source, namespace, name: local }
                : local,
            );
          }
        }
        break;
      }
      case 'ExportDefaultDeclaration': {
        const { declaration } = node;
        if (
          declaration.type === 'FunctionDeclaration' ||
          declaration.type === 'ClassDeclaration'
        ) {
          // Keep anonymous default functions hoisted for cyclic imports.
          declaration.id ??= {
            ...identifier(moduleScope.generateUid('rsbuild_default')),
            start: declaration.start,
            end: declaration.start,
          };
          exports.set('default', declaration.id.name);
          body.push(declaration);
        } else {
          const name = moduleScope.generateUid('rsbuild_default');
          exports.set('default', name);
          body.push(declare(name, declaration));
        }
        break;
      }
      default:
        body.push(node);
    }
  }

  // Local exports can precede imports. Resolve them after collecting all
  // bindings, then install getters before awaiting dependencies in source order.
  const registrations = Array.from(exports, ([name, value]) => {
    const binding =
      typeof value === 'string' ? (imports.get(value) ?? value) : value;
    const getter: AstNode = {
      type: 'ArrowFunctionExpression',
      params: [],
      body: identifier(
        typeof binding === 'string' ? binding : binding.namespace,
      ),
      expression: true,
      async: false,
      generator: false,
      id: null,
    };
    if (typeof binding === 'string') {
      return statement(call(runtime, 'exportName', literal(name), getter));
    }
    return statement(
      call(
        runtime,
        'exportFrom',
        literal(name),
        binding.source,
        getter,
        ...(binding.name === undefined ? [] : [literal(binding.name)]),
      ),
    );
  });
  program.hashbang = null;
  // Synthetic walker nodes may omit source positions.
  program.body = [...registrations, ...requests, ...body] as Statement[];
  return runtime;
};

export const transformModule = (
  source: string,
  filename: string,
): JsOutput & { runtime: string } => {
  const references = new Map<Node, AstNode>();
  let runtime = '';
  const plugin: JsPlugin = {
    name: 'rsbuild-esm-runner',
    semantic: true,
    visitor: {
      Program(program, ctx) {
        runtime = lowerModule(program, ctx.scope, references);
      },
      Identifier(node, ctx) {
        const value = references.get(node);
        if (!value) {
          return;
        }
        const { parent, key } = ctx;
        if (parent?.type === 'Property' && parent.shorthand) {
          parent.shorthand = false;
          // A non-computed __proto__: value would set the object's prototype.
          if (node.name === '__proto__') {
            parent.computed = true;
            parent.key = {
              ...literal(node.name),
              start: node.start,
              end: node.end,
            };
          }
        }
        // A namespace property call would otherwise bind the namespace as this.
        if (
          (parent?.type === 'CallExpression' && key === 'callee') ||
          (parent?.type === 'TaggedTemplateExpression' && key === 'tag')
        ) {
          ctx.replace({
            type: 'SequenceExpression',
            expressions: [literal(0), value],
          });
        } else {
          ctx.replace({ ...value });
        }
      },
      ImportExpression(node, ctx) {
        if (node.phase) {
          throw new Error(
            'Dynamic import source/defer phases are not supported',
          );
        }
        ctx.replace(
          call(
            runtime,
            'dynamicImport',
            node.source,
            ...(node.options ? [node.options] : []),
          ),
        );
      },
      MetaProperty(node, ctx) {
        if (node.meta.name === 'import') {
          ctx.replace(member(runtime, 'meta'));
        }
      },
    },
  };
  const output = transformSync(source, {
    filename,
    sourceMap: true,
    parser: {
      sourceType: 'module',
      lang: 'js',
      preserveParens: false,
      semanticErrors: true,
    },
    plugins: [plugin],
  });
  return { ...output, runtime };
};
