import { join } from 'node:path';
import { expect, test } from '@e2e/helper';
import { rs } from 'rstack/test';

type Bundle = {
  instance: { value: number };
  load: () => Promise<{ value: number }>;
};

test.for([false, true])(
  'should reuse only unchanged loaded chunks with output.module=%s',
  async (esm, { devOnly, copySrcDir, editFile }) => {
    const src = await copySrcDir();
    const result = await devOnly({
      config: {
        dev: { hmr: false, liveReload: false, lazyCompilation: false },
        environments: {
          node: {
            source: { entry: { index: join(src, 'index.js') } },
            output: { target: 'node', module: esm, filenameHash: false },
          },
        },
      },
    });
    const { loadBundle } = result.server!.environments.node;
    const load = () => loadBundle<Bundle>('index', { reuse: true });
    const edit = async (file: string, value: number) => {
      const before = result.getDistFiles();
      const done = Promise.withResolvers<void>();
      result.instance.onAfterDevCompile(() => {
        // Ignore duplicate notifications for the preceding edit.
        if (
          Object.entries(result.getDistFiles()).some(
            ([path, content]) => content !== before[path],
          )
        ) {
          done.resolve();
        }
      });
      await editFile(join(src, file), (code) =>
        code.replace(/\d/, String(value)),
      );
      await done.promise;
    };

    const first = await load();
    const defaultBundle = await loadBundle<Bundle>('index');
    await edit('lazy.js', 2);
    const second = await load();
    expect(second.instance).toBe(first.instance);
    expect((await second.load()).value).toBe(2);
    expect((await loadBundle<Bundle>('index')).instance).not.toBe(
      defaultBundle.instance,
    );

    await edit('lazy.js', 3);
    const [third, concurrent] = await Promise.all([load(), load()]);
    expect(third).toBe(concurrent);
    expect(third.instance).not.toBe(second.instance);
    expect((await third.load()).value).toBe(3);
    expect((await second.load()).value).toBe(2);

    await edit('index.js', 4);
    const fourth = await load();
    expect(fourth.instance.value).toBe(4);
    expect((await fourth.load()).value).toBe(3);
  },
);

const trackBundleCaches = () => {
  const originalMapSet = Reflect.get(Map.prototype, 'set') as (
    this: Map<unknown, unknown>,
    key: unknown,
    value: unknown,
  ) => Map<unknown, unknown>;
  const caches = new Set<Map<unknown, unknown>>();
  const spy = rs.spyOn(Map.prototype, 'set').mockImplementation(function (
    this: Map<unknown, unknown>,
    key: unknown,
    value: unknown,
  ) {
    if (
      key === 'index' &&
      typeof value === 'object' &&
      value !== null &&
      'result' in value &&
      'update' in value
    ) {
      caches.add(this);
    }
    return originalMapSet.call(this, key, value);
  });
  return {
    caches,
    [Symbol.dispose]: () => spy.mockRestore(),
  };
};

test.for([false, true])(
  'should not evaluate or retain reusable bundle when closed on the same tick with output.module=%s',
  async (esm, { devOnly, copySrcDir, editFile }) => {
    const src = await copySrcDir();
    const eventKey = `__rsbuild_load_bundle_close_race_${esm}_${Date.now()}`;
    const events: string[] = [];
    (globalThis as Record<string, unknown>)[eventKey] = events;

    try {
      await editFile(
        join(src, 'index.js'),
        (code) =>
          `globalThis[${JSON.stringify(eventKey)}].push('evaluated');\n${code}`,
      );

      using tracked = trackBundleCaches();
      const result = await devOnly({
        config: {
          dev: { hmr: false, liveReload: false, lazyCompilation: false },
          environments: {
            node: {
              source: { entry: { index: join(src, 'index.js') } },
              output: { target: 'node', module: esm, filenameHash: false },
            },
          },
        },
      });
      result.instance.onCloseDevServer(() => {
        events.push('onCloseDevServer');
      });

      const { loadBundle } = result.server!.environments.node;
      const pending = loadBundle<Bundle>('index', { reuse: true });
      const closing = result.server!.close();
      await expect(pending).rejects.toThrow('The dev server has been closed.');
      await closing;

      expect(events).toEqual(['onCloseDevServer']);
      expect(tracked.caches.size).toBe(0);
    } finally {
      delete (globalThis as Record<string, unknown>)[eventKey];
    }
  },
);

test.for([false, true])(
  'should clear and not repopulate bundleCaches when rebuilt loadBundle races with server.close with output.module=%s',
  async (esm, { devOnly, copySrcDir, editFile }) => {
    const src = await copySrcDir();
    const eventKey = `__rsbuild_load_bundle_rebuild_close_race_${esm}_${Date.now()}`;
    const events: string[] = [];
    (globalThis as Record<string, unknown>)[eventKey] = events;

    try {
      await editFile(
        join(src, 'index.js'),
        (code) =>
          `globalThis[${JSON.stringify(eventKey)}].push('evaluated');\n${code}`,
      );

      using tracked = trackBundleCaches();
      const result = await devOnly({
        config: {
          dev: { hmr: false, liveReload: false, lazyCompilation: false },
          environments: {
            node: {
              source: { entry: { index: join(src, 'index.js') } },
              output: { target: 'node', module: esm, filenameHash: false },
            },
          },
        },
      });
      result.instance.onCloseDevServer(() => {
        events.push('onCloseDevServer');
      });

      const { loadBundle } = result.server!.environments.node;
      await loadBundle<Bundle>('index', { reuse: true });
      expect(events).toEqual(['evaluated']);
      expect(tracked.caches.size).toBe(1);
      const [bundleCache] = tracked.caches;
      expect(bundleCache.size).toBe(1);

      const before = result.getDistFiles();
      const rebuilt = Promise.withResolvers<void>();
      result.instance.onAfterDevCompile(() => {
        if (
          Object.entries(result.getDistFiles()).some(
            ([path, content]) => content !== before[path],
          )
        ) {
          rebuilt.resolve();
        }
      });
      await editFile(join(src, 'index.js'), (code) =>
        code.replace('value: 1', 'value: 2'),
      );
      await rebuilt.promise;

      events.length = 0;
      const pending = loadBundle<Bundle>('index', { reuse: true });
      const closing = result.server!.close();
      await expect(pending).rejects.toThrow('The dev server has been closed.');
      await closing;

      expect(events).toEqual(['onCloseDevServer']);
      expect(bundleCache.size).toBe(0);
    } finally {
      delete (globalThis as Record<string, unknown>)[eventKey];
    }
  },
);
