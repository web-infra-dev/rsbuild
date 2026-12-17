import { once } from 'node:events';
import type http from 'node:http';
import type http2 from 'node:http2';
import type net from 'node:net';
import { expect, test } from '@e2e/helper';
import { createRsbuild, type RsbuildPlugin } from '@rsbuild/core';
import { getRandomPort } from '@rstackjs/test-utils';

test('should set the port via server.port', async ({ page, dev }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  const port = await getRandomPort();
  const rsbuild = await dev({
    config: {
      server: {
        port,
      },
    },
  });

  expect(rsbuild.port).toBe(port);

  const locator = page.locator('#test');
  await expect(locator).toHaveText('Hello Rsbuild!');

  expect(errors).toEqual([]);
});

test('should resolve server.port 0 to the actual port', async ({
  page,
  dev,
}) => {
  let hookPort: number | undefined;
  const plugin: RsbuildPlugin = {
    name: 'test-port',
    setup(api) {
      api.onAfterStartDevServer(({ port }) => {
        hookPort = port;
      });
    },
  };

  const rsbuild = await dev({
    config: {
      server: {
        port: 0,
        strictPort: true,
      },
      dev: {
        assetPrefix: true,
      },
      plugins: [plugin],
    },
  });

  expect(rsbuild.port).toBeGreaterThan(0);
  expect(rsbuild.server?.port).toBe(rsbuild.port);
  expect(rsbuild.instance.context.devServer?.port).toBe(rsbuild.port);
  expect(hookPort).toBe(rsbuild.port);
  expect(rsbuild.urls).toContain(`http://localhost:${rsbuild.port}`);

  const address = rsbuild.server?.httpServer?.address();
  expect(
    address && typeof address !== 'string' ? address.port : undefined,
  ).toBe(rsbuild.port);

  const scriptSrc = await page
    .locator('script[src]')
    .first()
    .getAttribute('src');
  expect(scriptSrc).toContain(`http://localhost:${rsbuild.port}/`);
  await expect(page.locator('#test')).toHaveText('Hello Rsbuild!');
});

test('should assign distinct ports to concurrent startDevServer calls', async () => {
  const basePort = await getRandomPort();
  let enteredSetupCount = 0;
  let releaseSetup!: () => void;
  const allEnteredSetup = new Promise<void>((resolve) => {
    releaseSetup = resolve;
  });

  const createInstance = () =>
    createRsbuild({
      cwd: import.meta.dirname,
      config: {
        server: {
          host: '127.0.0.1',
          port: basePort,
          setup: async () => {
            enteredSetupCount += 1;
            if (enteredSetupCount === 2) {
              releaseSetup();
            }
            await allEnteredSetup;
          },
        },
      },
    });

  const [rsbuild1, rsbuild2] = await Promise.all([
    createInstance(),
    createInstance(),
  ]);

  const servers: Array<{ close: () => Promise<void> }> = [];
  try {
    const [result1, result2] = await Promise.all([
      rsbuild1.startDevServer({ getPortSilently: true }),
      rsbuild2.startDevServer({ getPortSilently: true }),
    ]);
    servers.push(result1.server, result2.server);

    expect(result1.port).not.toBe(result2.port);
    expect([result1.port, result2.port]).toContain(basePort);

    const [res1, res2] = await Promise.all([
      fetch(`http://127.0.0.1:${result1.port}/`),
      fetch(`http://127.0.0.1:${result2.port}/`),
    ]);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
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

test('should buffer early HTTP and WebSocket requests until startDevServer is ready', async () => {
  let earlyHttpPromise: Promise<Response> | undefined;
  let earlyWsOpenPromise: Promise<void> | undefined;
  let earlyWs: WebSocket | undefined;
  let preRegisteredUpgradeCalls = 0;
  let preRegisteredCallsBeforeSetupDone = -1;

  const rsbuild = await createRsbuild({
    cwd: import.meta.dirname,
    config: {
      server: {
        host: '127.0.0.1',
        port: 0,
        setup: async ({ server, environments }) => {
          server.httpServer!.on('upgrade', () => {
            preRegisteredUpgradeCalls += 1;
          });

          const requestQueued = once(server.httpServer!, 'request');
          const upgradeQueued = waitForUpgradePacket(server.httpServer!);

          earlyHttpPromise = fetch(
            `http://127.0.0.1:${server.port}/early-check`,
          );
          const token = environments.web.webSocketToken;
          earlyWs = new WebSocket(
            `ws://127.0.0.1:${server.port}/rsbuild-hmr?token=${token}`,
          );
          earlyWsOpenPromise = new Promise<void>((resolve, reject) => {
            earlyWs!.addEventListener('open', () => resolve(), { once: true });
            earlyWs!.addEventListener(
              'error',
              () => reject(new Error('Early WebSocket failed to connect')),
              { once: true },
            );
          });

          await Promise.all([requestQueued, upgradeQueued]);
          preRegisteredCallsBeforeSetupDone = preRegisteredUpgradeCalls;

          return () => {
            server.middlewares.use('/early-check', (_req, res) => {
              res.end('ready');
            });
          };
        },
      },
    },
  });

  let devServer: { close: () => Promise<void> } | undefined;
  try {
    const result = await rsbuild.startDevServer({ getPortSilently: true });
    devServer = result.server;

    expect(preRegisteredCallsBeforeSetupDone).toBe(0);
    expect(preRegisteredUpgradeCalls).toBe(1);

    const earlyRes = await earlyHttpPromise!;
    expect(earlyRes.status).toBe(200);
    expect(await earlyRes.text()).toBe('ready');

    await earlyWsOpenPromise!;
  } finally {
    earlyWs?.close();
    await devServer?.close();
  }
});
