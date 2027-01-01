import { basename, resolve } from 'node:path';
import {
  type BundleCache,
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

function createLoader(esm = false) {
  const cache: BundleCache = new Map();
  const options = { target: 'node', output: { module: esm } };
  return <T>(files: Record<string, string>) => {
    const stats = {
      compilation: { options },
      hasErrors: () => false,
      toJson: () => ({
        outputPath: resolve('dist'),
        entrypoints: { app: { chunks: [0] } },
        chunks: Object.keys(files).map((file, id) => ({
          id,
          entry: id === 0,
          files: [file],
        })),
      }),
    } as unknown as Rspack.Stats;
    return loadBundle<T>(
      stats,
      'app',
      {
        ...utils,
        readFileSync: (file) => files[basename(file)],
      },
      cache,
    );
  };
}

test('should invalidate transitive dependencies and changed output membership', async () => {
  const load = createLoader();
  const files = {
    'app.js': "module.exports = require('./shared.js')",
    'shared.js': "module.exports = require('./leaf.js')",
    'leaf.js': 'module.exports = { value: 1 }',
  };
  const first = await load({ ...files, 'unused.js': '' });
  expect(await load({ ...files, 'unused.js': 'changed' })).toBe(first);
  const renamed = await load({ ...files, 'other.js': '' });
  expect(renamed).not.toBe(first);
  const removed = await load(files);
  expect(removed).not.toBe(renamed);
  files['leaf.js'] = 'module.exports = { value: 2 }';
  expect(await load(files)).toEqual({ value: 2 });
});

test('should pin a pending import and its dependencies to one compilation', async () => {
  const load = createLoader(true);
  const files = {
    'app.js': `
      export let resume;
      export const gate = new Promise(resolve => { resume = resolve });
      export const load = () => import('./lazy.js');
    `,
    'lazy.js': `
      import { gate } from './app.js';
      await gate;
      export const value = (await import('./leaf.js')).value;
    `,
    'leaf.js': 'export const value = 1',
  };
  type Bundle = { resume: () => void; load: () => Promise<{ value: number }> };
  const first = await load<Bundle>(files);
  const pending = first.load();
  files['leaf.js'] = 'export const value = 2';
  const second = await load<Bundle>(files);
  first.resume();
  second.resume();
  expect((await pending).value).toBe(1);
  expect((await second.load()).value).toBe(2);
});

test('should replace a runner after an external import outside the output snapshot', async () => {
  const load = createLoader();
  const files = {
    'app.js':
      "exports.load = () => import('data:text/javascript,export default 1')",
  };
  const first = await load<{ load: () => Promise<unknown> }>(files);
  await first.load();
  expect(await load(files)).not.toBe(first);
});

test('should replace a runner after a lazy CJS module throws during evaluation', async () => {
  const load = createLoader(false);
  const files = {
    'app.js': `
      exports.state = { fail: true };
      exports.load = () => require('./lazy.js');
    `,
    'lazy.js': `
      if (require('./app.js').state.fail) {
        throw new Error('boom-cjs');
      }
      module.exports = { ok: 42 };
    `,
    'unused.js': '1',
  };
  type Bundle = { state: { fail: boolean }; load: () => { ok: number } };
  const first = await load<Bundle>(files);
  expect(() => first.load()).toThrow('boom-cjs');
  first.state.fail = false;

  const second = await load<Bundle>({ ...files, 'unused.js': '2' });
  expect(second).not.toBe(first);
  second.state.fail = false;
  expect(second.load()).toEqual({ ok: 42 });
});

test('should replace a runner after a lazy CJS module imported from ESM throws during evaluation', async () => {
  const load = createLoader(true);
  const files = {
    'app.js': `
      export const load = () => import('./lazy.cjs');
      export const getState = () => import('./state.cjs');
    `,
    'state.cjs': 'module.exports = { fail: true };',
    'lazy.cjs': `
      if (require('./state.cjs').fail) {
        throw new Error('boom-esm-cjs');
      }
      module.exports = { ok: 42 };
    `,
    'unused.js': 'export const value = 1;',
  };
  type Bundle = {
    load: () => Promise<{ default: { ok: number }; ok: number }>;
    getState: () => Promise<{ default: { fail: boolean } }>;
  };
  const first = await load<Bundle>(files);
  await expect(first.load()).rejects.toThrow('boom-esm-cjs');
  (await first.getState()).default.fail = false;

  const second = await load<Bundle>({
    ...files,
    'unused.js': 'export const value = 2;',
  });
  expect(second).not.toBe(first);
  (await second.getState()).default.fail = false;
  const lazy = await second.load();
  expect(lazy.default).toEqual({ ok: 42 });
  expect(lazy.ok).toBe(42);
});

test('should replace a runner after a lazy ESM module fails to parse', async () => {
  const load = createLoader(true);
  const files = {
    'app.js': "export const load = () => import('./lazy.js');",
    'lazy.js': 'export const = ;',
    'unused.js': 'export const value = 1;',
  };
  type Bundle = { load: () => Promise<unknown> };
  const first = await load<Bundle>(files);
  await expect(first.load()).rejects.toThrow(/Unexpected token/);

  const second = await load<Bundle>({
    ...files,
    'unused.js': 'export const value = 2;',
  });
  expect(second).not.toBe(first);
});
