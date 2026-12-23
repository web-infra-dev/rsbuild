import path from 'node:path';
import {
  createCacheableFunction,
  loadBundle,
  type ServerUtils,
} from '../src/server/environment';
import type { Rspack } from '../src/types';

const stats = {} as Rspack.Stats;
const utils = {} as ServerUtils;

test('should cache pending calls for the same compilation and entry', async () => {
  let resolveGetter: ((value: string) => void) | undefined;
  const getter = rstest.fn(
    () =>
      new Promise<string>((resolve) => {
        resolveGetter = resolve;
      }),
  );
  const cacheableGetter = createCacheableFunction(getter);

  const first = cacheableGetter(stats, 'index', utils);
  const second = cacheableGetter(stats, 'index', utils);

  expect(first).toBe(second);
  await Promise.resolve();
  expect(getter).toHaveBeenCalledTimes(1);

  resolveGetter?.('result');
  await expect(first).resolves.toBe('result');
  await expect(second).resolves.toBe('result');
  await expect(cacheableGetter(stats, 'index', utils)).resolves.toBe('result');
  expect(getter).toHaveBeenCalledTimes(1);
});

test('should retry after a pending call rejects', async () => {
  const error = new Error('failed');
  const getter = rstest
    .fn()
    .mockRejectedValueOnce(error)
    .mockResolvedValueOnce('result');
  const cacheableGetter = createCacheableFunction<string>(getter);

  const first = cacheableGetter(stats, 'index', utils);
  const second = cacheableGetter(stats, 'index', utils);

  expect(first).toBe(second);
  await expect(first).rejects.toBe(error);
  await expect(cacheableGetter(stats, 'index', utils)).resolves.toBe('result');
  expect(getter).toHaveBeenCalledTimes(2);
});

test('shares chunks and their external maps across entries of one ESM compilation', async () => {
  const outputPath = path.resolve('/virtual/dist');
  const map = path.join(outputPath, 'maps/custom.map');
  const files = new Map([
    [path.join(outputPath, 'first.mjs'), 'export const value = 1;'],
    [
      path.join(outputPath, 'second.mjs'),
      `export const value = 2;\n//# sourceMappingURL=./maps/custom.map`,
    ],
    [map, '{"version":3,"sources":[],"names":[],"mappings":""}'],
  ]);
  const compilation = {
    compilation: { options: { output: { module: true }, target: 'node' } },
    toJson: () => ({
      outputPath,
      chunks: [
        { id: 1, entry: true, files: ['first.mjs'] },
        { id: 2, entry: true, files: ['second.mjs'] },
      ],
      entrypoints: { first: { chunks: [1] }, second: { chunks: [2] } },
    }),
  } as unknown as Rspack.Stats;
  const readFileSync = rstest.fn((file: string) => files.get(file)!);
  const server = { readFileSync } as unknown as ServerUtils;

  const load = (name: string) => loadBundle(compilation, name, server);
  await expect(load('first')).resolves.toMatchObject({ value: 1 });
  expect(readFileSync).toHaveBeenCalledWith(map);
  files.clear();
  await expect(load('second')).resolves.toMatchObject({ value: 2 });
  expect(readFileSync).toHaveBeenCalledTimes(3);
});
