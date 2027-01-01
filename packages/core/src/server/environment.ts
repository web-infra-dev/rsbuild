import { isBuiltin } from 'node:module';
import { join } from 'node:path';
import { color } from '../helpers';
import type { EnvironmentContext, Rspack } from '../types';
import { run } from './runner';
import type { CompilerOptions } from './runner/type';

export type ServerUtils = {
  readFileSync: (fileName: string) => string;
  environment: EnvironmentContext;
};

type LoadBundleStats = Pick<
  Rspack.StatsCompilation,
  'chunks' | 'entrypoints' | 'outputPath'
> & {
  outputFilePaths?: Set<string>;
  outputs?: Map<string, string>;
};

type CachedBundle = {
  result: Promise<unknown>;
  update: (
    path: string,
    options: CompilerOptions,
    next: Map<string, string>,
  ) => boolean;
};

export type BundleCache = Map<string, CachedBundle>;

function createCachedBundle(
  bundlePath: string,
  dist: string,
  compilerOptions: CompilerOptions,
  outputs: Map<string, string>,
): CachedBundle {
  const loaded = new Set<string>();
  const {
    target,
    output: { module },
  } = compilerOptions;
  let pending = 0;
  let invalid = false;

  const track = (evaluation: Promise<unknown>) => {
    pending++;
    void evaluation.then(
      () => pending--,
      () => {
        pending--;
        invalid = true;
      },
    );
  };

  const result = run({
    bundlePath,
    dist,
    compilerOptions,
    readFileSync(file) {
      loaded.add(file);
      return outputs.get(file)!;
    },
    isOutputFile: (file) => outputs.has(file),
    onExternal(specifier) {
      if (!isBuiltin(specifier)) {
        invalid = true;
      }
    },
    onImport: track,
    onError() {
      invalid = true;
    },
  });
  track(result);

  return {
    result,
    update(path: string, options: CompilerOptions, next: Map<string, string>) {
      if (
        pending ||
        invalid ||
        path !== bundlePath ||
        compilerOptions !== options ||
        target !== options.target ||
        module !== options.output.module ||
        outputs.size !== next.size
      ) {
        return false;
      }
      for (const [file, content] of next) {
        if (
          !outputs.has(file) ||
          (loaded.has(file) && outputs.get(file) !== content)
        ) {
          return false;
        }
      }
      // Only future imports see the new snapshot. Replaced runners keep theirs.
      outputs = next;
      return true;
    },
  };
}

// Reuse stats data across entries without retaining old compilations.
const loadBundleStatsCache = new WeakMap<Rspack.Stats, LoadBundleStats>();

export const loadBundle = async <T>(
  stats: Rspack.Stats,
  entryName: string,
  utils: ServerUtils,
  cache?: BundleCache,
): Promise<T> => {
  let loadBundleStats = loadBundleStatsCache.get(stats);
  if (!loadBundleStats) {
    loadBundleStats = {
      ...stats.toJson({
        all: false,
        chunks: true,
        entrypoints: true,
        ids: true,
        outputPath: true,
      }),
    };
    loadBundleStatsCache.set(stats, loadBundleStats);
  }

  const { chunks, entrypoints, outputPath } = loadBundleStats;

  if (cache && !loadBundleStats.outputs) {
    if (stats.hasErrors()) {
      cache.clear();
      throw new Error('[rsbuild:loadBundle] Compilation failed.');
    }
    for (const name of cache.keys()) {
      if (!entrypoints?.[name]) {
        cache.delete(name);
      }
    }
  }

  if (!entrypoints?.[entryName]) {
    throw new Error(
      `${color.dim('[rsbuild:loadBundle]')} Can't find entry: ${color.yellow(entryName)}`,
    );
  }

  const { chunks: entryChunks = [] } = entrypoints[entryName];

  // find main entryChunk from chunks
  const files = entryChunks.reduce<string[]>((prev, entryChunkId) => {
    const chunk = chunks?.find(
      (chunk) => chunk.entry && chunk.id === entryChunkId,
    );

    return chunk?.files
      ? prev.concat(chunk.files.filter((file) => !file.endsWith('.css')))
      : prev;
  }, []);

  if (files.length === 0) {
    throw new Error(
      `${color.dim('[rsbuild:loadBundle]')} Failed to get bundle by entryName: ${color.yellow(
        entryName,
      )}`,
    );
  }

  // An entrypoint should have only one entryChunk, but there may be some boundary cases
  if (files.length > 1) {
    throw new Error(
      `${color.dim('[rsbuild:loadBundle]')} Only support load single entry chunk, but got ${color.yellow(
        files.length,
      )}: ${files.join(',')}`,
    );
  }

  let { outputFilePaths } = loadBundleStats;
  if (!outputFilePaths) {
    outputFilePaths = new Set<string>();
    for (const chunk of chunks || []) {
      for (const file of chunk.files!) {
        outputFilePaths.add(join(outputPath!, file));
      }
    }
    loadBundleStats.outputFilePaths = outputFilePaths;
  }

  const bundlePath = files[0];
  const compilerOptions = stats.compilation.options;
  if (!cache) {
    return run<T>({
      bundlePath,
      dist: outputPath!,
      compilerOptions,
      readFileSync: utils.readFileSync,
      isOutputFile: (modulePath: string) => outputFilePaths.has(modulePath),
    });
  }

  // Pin the bytes before evaluation. A later watch build may overwrite the
  // output filesystem while a dynamic import is linking its dependencies.
  const outputs = (loadBundleStats.outputs ??= new Map(
    Array.from(outputFilePaths, (file) => [file, utils.readFileSync(file)]),
  ));
  const previous = cache.get(entryName);
  if (previous?.update(bundlePath, compilerOptions, outputs)) {
    return previous.result as Promise<T>;
  }

  const current = createCachedBundle(
    bundlePath,
    outputPath!,
    compilerOptions,
    outputs,
  );
  cache.set(entryName, current);
  return current.result as Promise<T>;
};

export const getTransformedHtml = (
  entryName: string,
  utils: ServerUtils,
): string => {
  const { htmlPaths, distPath } = utils.environment;
  const htmlPath = htmlPaths[entryName];

  if (!htmlPath) {
    throw new Error(
      `${color.dim('[rsbuild:getTransformedHtml]')} Failed to get HTML file by entryName: ${color.yellow(
        entryName,
      )}`,
    );
  }

  const fileName = join(distPath, htmlPath);

  const fileContent = utils.readFileSync(fileName);

  return fileContent;
};

export const createCacheableFunction = <T>(
  getter: (
    stats: Rspack.Stats,
    entryName: string,
    utils: ServerUtils,
  ) => Promise<T> | T,
) => {
  const cache = new WeakMap<Rspack.Stats, Map<string, Promise<T>>>();

  return (
    stats: Rspack.Stats,
    entryName: string,
    utils: ServerUtils,
  ): Promise<T> => {
    let cachedEntries = cache.get(stats);
    if (!cachedEntries) {
      cachedEntries = new Map();
      cache.set(stats, cachedEntries);
    }

    const cachedPromise = cachedEntries.get(entryName);
    if (cachedPromise) {
      return cachedPromise;
    }

    // Cache the pending promise so concurrent calls share the same execution.
    const promise = Promise.resolve()
      .then(() => getter(stats, entryName, utils))
      .catch((error) => {
        // Do not cache failures, allowing the next call to retry.
        cachedEntries.delete(entryName);
        throw error;
      });

    cachedEntries.set(entryName, promise);
    return promise;
  };
};
