import net from 'node:net';
import { setImmediate } from 'node:timers/promises';
import { expect, recordPluginHooks, test } from '@e2e/helper';
import {
  createRsbuild,
  type RsbuildDevServer,
  type RsbuildPlugin,
  type RsbuildPreviewServer,
} from '@rsbuild/core';
import { getRandomPort } from '@rstackjs/test-utils';

const HOST = '127.0.0.1';

const expectPortAvailable = async (port: number) => {
  const server = net.createServer();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: HOST, port }, resolve);
  });

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
};

test('should run plugin hooks correctly when running build', async ({
  build,
}) => {
  const { plugin, hooks } = recordPluginHooks();
  const rsbuild = await build({
    config: {
      plugins: [plugin],
    },
  });

  await rsbuild.close();

  expect(hooks).toEqual([
    'ModifyRsbuildConfig',
    'ModifyEnvironmentConfig',
    'ModifyBundlerChain',
    'ModifyBundlerConfig',
    'BeforeCreateCompiler',
    'AfterCreateCompiler',
    'BeforeBuild',
    'BeforeEnvironmentCompile',
    'ModifyHTMLTags',
    'ModifyHTML',
    'AfterEnvironmentCompile',
    'AfterBuild',
    'CloseBuild',
  ]);
});

test('should run plugin hooks correctly when running build and mode is development', async ({
  build,
}) => {
  const { plugin, hooks } = recordPluginHooks();
  const rsbuild = await build({
    config: {
      mode: 'development',
      plugins: [plugin],
    },
  });

  await rsbuild.close();

  expect(hooks).toEqual([
    'ModifyRsbuildConfig',
    'ModifyEnvironmentConfig',
    'ModifyBundlerChain',
    'ModifyBundlerConfig',
    'BeforeCreateCompiler',
    'AfterCreateCompiler',
    'BeforeBuild',
    'BeforeEnvironmentCompile',
    'ModifyHTMLTags',
    'ModifyHTML',
    'AfterEnvironmentCompile',
    'AfterBuild',
    'CloseBuild',
  ]);
});

test('should run plugin hooks correctly when running startDevServer', async ({
  dev,
}) => {
  const { plugin, hooks } = recordPluginHooks();
  const rsbuild = await dev({
    config: {
      plugins: [plugin],
    },
  });

  await rsbuild.close();

  expect(hooks.filter((name) => name.includes('DevServer'))).toEqual([
    'BeforeStartDevServer',
    'AfterStartDevServer',
    'CloseDevServer',
  ]);

  // compile is async, so the execution order of AfterStartDevServer and the compile hooks is uncertain
  expect(hooks.filter((name) => name !== 'AfterStartDevServer')).toEqual([
    'ModifyRsbuildConfig',
    'ModifyEnvironmentConfig',
    'BeforeStartDevServer',
    'ModifyBundlerChain',
    'ModifyBundlerConfig',
    'BeforeCreateCompiler',
    'AfterCreateCompiler',
    'BeforeDevCompile',
    'BeforeEnvironmentCompile',
    'ModifyHTMLTags',
    'ModifyHTML',
    'AfterEnvironmentCompile',
    'AfterDevCompile',
    'DevCompileDone',
    'CloseDevServer',
  ]);
});

test('should run plugin hooks correctly when running preview', async () => {
  const { plugin, hooks } = recordPluginHooks();
  const rsbuild = await createRsbuild({
    cwd: import.meta.dirname,
    config: {
      plugins: [plugin],
    },
  });

  rsbuild.onConfigResolved(({ config }) => {
    expect(config).toBe(rsbuild.getNormalizedConfig());
    hooks.push('ConfigResolved');
  });

  rsbuild.onClosePreviewServer(async () => {
    // Verify that close() waits for async hooks to complete.
    await setImmediate();
    hooks.push('AsyncPreviewCleanup');
  });

  const result = await rsbuild.preview({
    checkDistDir: false,
  });

  await Promise.all([result.server.close(), result.server.close()]);
  await result.server.close();

  expect(hooks).toEqual([
    'ModifyRsbuildConfig',
    'ModifyEnvironmentConfig',
    'ConfigResolved',
    'BeforeStartPreviewServer',
    'AfterStartPreviewServer',
    'AsyncPreviewCleanup',
    'ClosePreviewServer',
  ]);
});

test('should run preview cleanup after the HTTP server has closed', async () => {
  const rsbuild = await createRsbuild({
    cwd: import.meta.dirname,
    config: { server: { host: HOST, port: 0 } },
  });
  let closeCalls = 0;
  rsbuild.onClosePreviewServer(() => {
    closeCalls++;
  });

  const { server } = await rsbuild.preview({ checkDistDir: false });
  await new Promise<void>((resolve, reject) => {
    server.httpServer!.close((err) => (err ? reject(err) : resolve()));
  });
  await server.close();
  expect(closeCalls).toBe(1);
});

test('should close dev server when onAfterStartDevServer throws', async () => {
  const port = await getRandomPort();
  let devServer: RsbuildDevServer | undefined;
  let closeHookCalled = false;
  const plugin: RsbuildPlugin = {
    name: 'throw-in-after-start-dev-server',
    setup(api) {
      api.onBeforeStartDevServer(({ server }) => {
        devServer = server;
      });
      api.onAfterStartDevServer(() => {
        throw new Error('Failed to start dev server');
      });
      api.onCloseDevServer(() => {
        closeHookCalled = true;
      });
    },
  };
  const rsbuild = await createRsbuild({
    cwd: import.meta.dirname,
    config: {
      server: { host: HOST, port },
      plugins: [plugin],
    },
  });

  try {
    await expect(
      rsbuild.startDevServer({ getPortSilently: true }),
    ).rejects.toThrow('Failed to start dev server');
    expect(closeHookCalled).toBe(true);
    await expectPortAvailable(port);
  } finally {
    await devServer?.close();
  }
});

test('should close dev server resources when startup fails before listen', async () => {
  const port = await getRandomPort();
  const sigtermListeners = process.listenerCount('SIGTERM');
  let closeHookCalled = false;
  const rsbuild = await createRsbuild({
    cwd: import.meta.dirname,
    config: {
      server: {
        host: HOST,
        port,
        // Runs after the compiler has been created.
        setup: () => () => {
          throw new Error('Failed to set up dev server');
        },
      },
    },
  });
  rsbuild.onCloseDevServer(() => {
    closeHookCalled = true;
  });

  await expect(
    rsbuild.startDevServer({ getPortSilently: true }),
  ).rejects.toThrow('Failed to set up dev server');
  expect(closeHookCalled).toBe(true);
  expect(process.listenerCount('SIGTERM')).toBe(sigtermListeners);
  await expectPortAvailable(port);
});

test('should release dev server port when onCloseDevServer throws after startup failure', async () => {
  const port = await getRandomPort();
  const rsbuild = await createRsbuild({
    cwd: import.meta.dirname,
    config: {
      server: {
        host: HOST,
        port,
        setup: () => {
          throw new Error('Failed to set up dev server');
        },
      },
    },
  });
  rsbuild.onCloseDevServer(() => {
    throw new Error('Failed to run close hook');
  });

  await expect(
    rsbuild.startDevServer({ getPortSilently: true }),
  ).rejects.toThrow('Failed to set up dev server');
  await expectPortAvailable(port);
});

test('should close preview server when onAfterStartPreviewServer throws', async () => {
  const port = await getRandomPort();
  let previewServer: RsbuildPreviewServer | undefined;
  let closeHookCalled = false;
  const plugin: RsbuildPlugin = {
    name: 'throw-in-after-start-preview-server',
    setup(api) {
      api.onBeforeStartPreviewServer(({ server }) => {
        previewServer = server;
      });
      api.onAfterStartPreviewServer(() => {
        throw new Error('Failed to start preview server');
      });
      api.onClosePreviewServer(() => {
        closeHookCalled = true;
      });
    },
  };
  const rsbuild = await createRsbuild({
    cwd: import.meta.dirname,
    config: {
      server: { host: HOST, port },
      plugins: [plugin],
    },
  });

  try {
    await expect(
      rsbuild.preview({ checkDistDir: false, getPortSilently: true }),
    ).rejects.toThrow('Failed to start preview server');
    expect(closeHookCalled).toBe(true);
    await expectPortAvailable(port);
  } finally {
    await previewServer?.close();
  }
});

test('should close preview server resources when startup fails before listen', async () => {
  const port = await getRandomPort();
  const sigtermListeners = process.listenerCount('SIGTERM');
  let closeHookCalled = false;
  const rsbuild = await createRsbuild({
    cwd: import.meta.dirname,
    config: {
      server: {
        host: HOST,
        port,
        setup: () => () => {
          throw new Error('Failed to set up preview server');
        },
      },
    },
  });
  rsbuild.onClosePreviewServer(() => {
    closeHookCalled = true;
  });

  await expect(
    rsbuild.preview({ checkDistDir: false, getPortSilently: true }),
  ).rejects.toThrow('Failed to set up preview server');
  expect(closeHookCalled).toBe(true);
  expect(process.listenerCount('SIGTERM')).toBe(sigtermListeners);
  await expectPortAvailable(port);
});
