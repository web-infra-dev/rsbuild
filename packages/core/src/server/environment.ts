import { join } from 'node:path';
import { color } from '../helpers';
import type { EnvironmentContext, Rspack } from '../types';
import { run } from './runner';
import { createBundleSnapshot } from './runner/bundleSnapshot';
import type { BundleReader } from './runner/type';

export type ServerUtils = {
  readFileSync: (fileName: string) => string;
  environment: EnvironmentContext;
};

type LoadBundleStats = Pick<
  Rspack.StatsCompilation,
  'chunks' | 'entrypoints' | 'outputPath'
> & {
  outputFilePaths?: Set<string>;
  snapshot?: BundleReader;
};

// Reuse stats data across entries without retaining old compilations.
const loadBundleStatsCache = new WeakMap<Rspack.Stats, LoadBundleStats>();

export const loadBundle = async <T>(
  stats: Rspack.Stats,
  entryName: string,
  utils: ServerUtils,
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
      for (const file of chunk.files ?? []) {
        outputFilePaths.add(join(outputPath!, file));
      }
    }
    loadBundleStats.outputFilePaths = outputFilePaths;
  }

  const compilerOptions = stats.compilation.options;
  // Keep lazy ESM imports tied to the compilation that loaded the entry.
  const reader: BundleReader = compilerOptions.output.module
    ? (loadBundleStats.snapshot ??= createBundleSnapshot(
        outputFilePaths,
        utils.readFileSync,
      ))
    : {
        readFileSync: utils.readFileSync,
        isOutputFile: (file) => outputFilePaths.has(file),
      };

  return run<T>({
    bundlePath: files[0],
    dist: outputPath!,
    compilerOptions,
    ...reader,
  });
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
