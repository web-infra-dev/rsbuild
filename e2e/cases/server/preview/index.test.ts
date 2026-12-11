import { once } from 'node:events';
import type http from 'node:http';
import type http2 from 'node:http2';
import net from 'node:net';
import { basename } from 'node:path';
import { expect, test } from '@e2e/helper';
import {
  createRsbuild,
  type RsbuildPlugin,
  type RsbuildPreviewServer,
} from '@rsbuild/core';
import { findFile, getRandomPort } from '@rstackjs/test-utils';

test('should preview dist files correctly', async ({ page, buildPreview }) => {
  await buildPreview();
  const rootEl = page.locator('#root');
  await expect(rootEl).toHaveText('Hello Rsbuild!');
});

test('should allow plugin to modify preview server config', async ({
  page,
  buildPreview,
}) => {
  const PORT = await getRandomPort();
  const plugin: RsbuildPlugin = {
    name: 'test',
    setup(api) {
      api.modifyRsbuildConfig((config) => {
        config.server ||= {};
        config.server.port = PORT;
        return config;
      });
    },
  };

  const result = await buildPreview({
    config: {
      plugins: [plugin],
    },
  });

  expect(result.port).toEqual(PORT);

  const rootEl = page.locator('#root');
  await expect(rootEl).toHaveText('Hello Rsbuild!');
});

test('should resolve server.port 0 for preview server', async ({
  page,
  buildPreview,
}) => {
  let hookPort: number | undefined;
  let previewServer: RsbuildPreviewServer | undefined;
  const plugin: RsbuildPlugin = {
    name: 'test-port',
    setup(api) {
      api.onBeforeStartPreviewServer(({ server }) => {
        previewServer = server;
      });
      api.onAfterStartPreviewServer(({ port }) => {
        hookPort = port;
      });
    },
  };

  const result = await buildPreview({
    config: {
      server: {
        port: 0,
        strictPort: true,
      },
      plugins: [plugin],
    },
  });

  expect(result.port).toBeGreaterThan(0);
  expect(previewServer?.port).toBe(result.port);
  expect(hookPort).toBe(result.port);

  const address = previewServer?.httpServer?.address();
  expect(
    address && typeof address !== 'string' ? address.port : undefined,
  ).toBe(result.port);

  await expect(page.locator('#root')).toHaveText('Hello Rsbuild!');
});

test('should serve multi-environment assets before returned setup middleware', async ({
  buildPreview,
}) => {
  const result = await buildPreview({
    config: {
      server: {
        htmlFallback: false,
        setup: ({ server }) => {
          return () => {
            server.middlewares.use((_req, res) => {
              res.statusCode = 404;
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.end('<html>SSR fallback</html>');
            });
          };
        },
      },
      environments: {
        web: {
          output: {
            assetPrefix: '/app',
            distPath: 'dist/client',
          },
        },
        node: {
          output: {
            target: 'node',
            distPath: 'dist/server',
          },
        },
      },
    },
  });

  const assetFile = findFile(
    result.getDistFiles(),
    /\/dist\/client\/static\/js\/.+\.js$/,
  );

  const res = await fetch(
    `http://localhost:${result.port}/app/static/js/${basename(assetFile)}`,
  );

  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('javascript');
  expect(await res.text()).toContain('Hello Rsbuild!');

  const siblingPrefixRes = await fetch(
    `http://localhost:${result.port}/app2/static/js/${basename(assetFile)}`,
  );
  expect(siblingPrefixRes.status).toBe(404);
  expect(await siblingPrefixRes.text()).toBe('<html>SSR fallback</html>');

  const serverBundleRes = await fetch(
    `http://localhost:${result.port}/index.js`,
  );
  expect(serverBundleRes.status).toBe(404);
  expect(await serverBundleRes.text()).toBe('<html>SSR fallback</html>');

  const nestedServerBundleRes = await fetch(
    `http://localhost:${result.port}/server/index.js`,
  );
  expect(nestedServerBundleRes.status).toBe(404);
  expect(await nestedServerBundleRes.text()).toBe('<html>SSR fallback</html>');
});

test('should assign distinct ports to concurrent preview calls', async () => {
  const basePort = await getRandomPort();
  let enteredSetupCount = 0;
  let releaseSetup!: () => void;
  const allEnteredSetup = new Promise<void>((resolve) => {
    releaseSetup = resolve;
  });

  const createInstance = (port: number) =>
    createRsbuild({
      cwd: import.meta.dirname,
      config: {
        server: {
          host: '127.0.0.1',
          port,
          setup: async ({ server }) => {
            enteredSetupCount += 1;
            if (enteredSetupCount === 4) {
              releaseSetup();
            }
            await allEnteredSetup;
            server.middlewares.use('/ping', (_req, res) => {
              res.end('ok');
            });
          },
        },
      },
    });

  const [rsbuild1, rsbuild2, rsbuild3, rsbuild4] = await Promise.all([
    createInstance(basePort),
    createInstance(basePort),
    createInstance(0),
    createInstance(0),
  ]);

  const servers: Array<{ close: () => Promise<void> }> = [];
  try {
    const [result1, result2, result3, result4] = await Promise.all([
      rsbuild1.preview({ checkDistDir: false, getPortSilently: true }),
      rsbuild2.preview({ checkDistDir: false, getPortSilently: true }),
      rsbuild3.preview({ checkDistDir: false, getPortSilently: true }),
      rsbuild4.preview({ checkDistDir: false, getPortSilently: true }),
    ]);
    servers.push(
      result1.server,
      result2.server,
      result3.server,
      result4.server,
    );

    expect(result1.port).not.toBe(result2.port);
    expect([result1.port, result2.port]).toContain(basePort);
    expect(result3.port).toBeGreaterThan(0);
    expect(result4.port).toBeGreaterThan(0);
    expect(result3.port).not.toBe(result4.port);

    const responses = await Promise.all(
      [result1, result2, result3, result4].map((result) =>
        fetch(`http://127.0.0.1:${result.port}/ping`),
      ),
    );
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');
    }
  } finally {
    releaseSetup();
    await Promise.all(servers.map((server) => server.close()));
  }
});

const waitForUpgradePacket = (server: http.Server | http2.Http2SecureServer) =>
  new Promise<void>((resolve) => {
    const onConnection = (socket: net.Socket) => {
      socket.once('data', (chunk: Buffer) => {
        if (chunk.toString('latin1').toLowerCase().includes('upgrade:')) {
          server.off('connection', onConnection);
          queueMicrotask(resolve);
        }
      });
    };
    server.on('connection', onConnection);
  });

test('should buffer early HTTP and upgrade requests until preview server is ready', async () => {
  let earlyHttpPromise: Promise<Response> | undefined;
  let earlyUpgradeResponsePromise: Promise<string> | undefined;
  let earlySocket: net.Socket | undefined;
  let setupCompleted = false;
  let upgradeCalledBeforeSetupCompleted = false;
  let upgradeCallCount = 0;

  const rsbuild = await createRsbuild({
    cwd: import.meta.dirname,
    config: {
      server: {
        host: '127.0.0.1',
        port: 0,
        setup: async ({ server }) => {
          // Register the upgrade listener before async setup completes to verify
          // it is not invoked until the preview server is ready.
          server.httpServer!.on(
            'upgrade',
            (_req: http.IncomingMessage, socket: net.Socket) => {
              upgradeCallCount += 1;
              if (!setupCompleted) {
                upgradeCalledBeforeSetupCompleted = true;
              }
              socket.write(
                'HTTP/1.1 101 Switching Protocols\r\n' +
                  'Upgrade: websocket\r\n' +
                  'Connection: Upgrade\r\n' +
                  '\r\n',
              );
              socket.end();
            },
          );

          const requestQueued = once(server.httpServer!, 'request');
          const upgradeQueued = waitForUpgradePacket(server.httpServer!);

          earlyHttpPromise = fetch(
            `http://127.0.0.1:${server.port}/early-check`,
          );

          earlySocket = net.connect({ host: '127.0.0.1', port: server.port });
          await once(earlySocket, 'connect');
          earlyUpgradeResponsePromise = new Promise<string>((resolve) => {
            earlySocket!.once('data', (chunk) => resolve(chunk.toString()));
          });
          earlySocket.write(
            'GET /early-ws HTTP/1.1\r\n' +
              'Host: 127.0.0.1\r\n' +
              'Connection: Upgrade\r\n' +
              'Upgrade: websocket\r\n' +
              '\r\n',
          );

          await Promise.all([requestQueued, upgradeQueued]);
          setupCompleted = true;

          return () => {
            server.middlewares.use('/early-check', (_req, res) => {
              res.end('ready');
            });
          };
        },
      },
    },
  });

  let previewServer: { close: () => Promise<void> } | undefined;
  try {
    const result = await rsbuild.preview({
      checkDistDir: false,
      getPortSilently: true,
    });
    previewServer = result.server;

    const earlyRes = await earlyHttpPromise!;
    expect(earlyRes.status).toBe(200);
    expect(await earlyRes.text()).toBe('ready');

    expect(upgradeCalledBeforeSetupCompleted).toBe(false);
    expect(upgradeCallCount).toBe(1);
    expect(await earlyUpgradeResponsePromise!).toContain(
      '101 Switching Protocols',
    );
  } finally {
    earlySocket?.destroy();
    await previewServer?.close();
  }
});
