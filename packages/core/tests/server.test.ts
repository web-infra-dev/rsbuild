import { EventEmitter, once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { defaultAllowedOrigins } from '../src/defaultConfig';
import {
  formatRoutes,
  getAddressUrls,
  getServerTerminator,
  isUrlPathUnderBase,
  joinUrlPath,
  listenServer,
  printServerURLs,
  removeBasePath,
  resolvePort,
} from '../src/server/helper';
import {
  createGatedHttpServer,
  createHttpServer,
} from '../src/server/httpServer';
import type { Connect, NormalizedConfig } from '../src/types';
import { logger } from '../src';

beforeEach(() => {
  const consoleLogSpy = rstest.spyOn(console, 'log');
  consoleLogSpy.mockImplementation(() => {});
});

const createIpv4 = (
  address: string,
  internal = false,
): os.NetworkInterfaceInfo => ({
  address,
  cidr: `${address}/24`,
  family: 'IPv4',
  internal,
  mac: '00:00:00:00:00:00',
  netmask: '255.255.255.0',
});

const localUrl = {
  label: 'Local:  ',
  url: 'http://localhost:3000',
};

const networkUrls = [
  {
    label: 'Network:  ',
    name: 'xray_tun',
    url: 'http://192.0.2.10:3000',
  },
  {
    label: 'Network:  ',
    name: 'Wi-Fi',
    url: 'http://198.51.100.20:3000',
  },
];

test('should resolve port 0 to an available port', async () => {
  const result = await resolvePort({
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: true,
    },
  } as NormalizedConfig);

  expect(result.port).toBeGreaterThan(0);
  expect(result.portTip).toBeUndefined();
});

test('should not probe next port when strictPort is enabled', async () => {
  const occupy = async (port = 0) => {
    const server = net.createServer();
    server.listen({ host: '127.0.0.1', port });
    await once(server, 'listening');
    const address = server.address();
    return {
      port: address && typeof address !== 'string' ? address.port : port,
      close: () =>
        new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        }),
    };
  };

  const blocker1 = await occupy();
  let blocker2: Awaited<ReturnType<typeof occupy>> | undefined;
  let listenSpy: ReturnType<typeof rstest.spyOn> | undefined;

  try {
    try {
      blocker2 = await occupy(blocker1.port + 1);
    } catch {
      // `port + 1` is already occupied.
    }

    listenSpy = rstest.spyOn(net.Server.prototype, 'listen');

    await expect(
      resolvePort({
        server: {
          host: '127.0.0.1',
          port: blocker1.port,
          strictPort: true,
        },
      } as NormalizedConfig),
    ).rejects.toThrow(/Port .* is occupied, please choose another one\./);

    expect(listenSpy).toHaveBeenCalledTimes(1);
  } finally {
    listenSpy?.mockRestore();
    await blocker2?.close();
    await blocker1.close();
  }
});

test('should detect an occupied 127.0.0.1 port when host is localhost', async () => {
  const blocker = net.createServer();
  blocker.listen({ host: '127.0.0.1', port: 0 });
  await once(blocker, 'listening');
  const blockerAddress = blocker.address();
  const occupiedPort =
    blockerAddress && typeof blockerAddress !== 'string'
      ? blockerAddress.port
      : 0;

  try {
    await expect(
      resolvePort({
        server: {
          host: 'localhost',
          port: occupiedPort,
          strictPort: true,
        },
      } as NormalizedConfig),
    ).rejects.toThrow(/Port .* is occupied, please choose another one\./);

    const result = await resolvePort({
      server: {
        host: 'localhost',
        port: occupiedPort,
        strictPort: false,
      },
    } as NormalizedConfig);
    expect(result.port).toBeGreaterThan(occupiedPort);
  } finally {
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  }
});

test('should bind an HTTP server directly and retry on EADDRINUSE', async () => {
  const blocker = net.createServer();
  blocker.listen({ host: '127.0.0.1', port: 0 });
  await once(blocker, 'listening');
  const blockerAddress = blocker.address();
  const occupiedPort =
    blockerAddress && typeof blockerAddress !== 'string'
      ? blockerAddress.port
      : 0;

  const server = http.createServer();
  try {
    const port = await listenServer(server, {
      host: '127.0.0.1',
      port: occupiedPort,
      strictPort: false,
    });

    expect(server.listening).toBe(true);
    expect(port).toBeGreaterThan(occupiedPort);
    const address = server.address();
    expect(address && typeof address !== 'string' ? address.port : 0).toBe(
      port,
    );
  } finally {
    await getServerTerminator(server)();
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  }
});

test('should keep retrying port 0 on EADDRINUSE instead of incrementing to port 1', async () => {
  const attemptedPorts: number[] = [];
  const fakeServer = Object.assign(new EventEmitter(), {
    listen(options: { port: number }) {
      attemptedPorts.push(options.port);
      if (attemptedPorts.length === 1) {
        const error = Object.assign(new Error('address already in use'), {
          code: 'EADDRINUSE',
        });
        queueMicrotask(() => {
          fakeServer.emit('error', error);
        });
      } else {
        queueMicrotask(() => {
          fakeServer.emit('listening');
        });
      }
      return fakeServer;
    },
    address() {
      return { port: 43210 };
    },
  }) as unknown as net.Server;

  const port = await listenServer(fakeServer, {
    host: '127.0.0.1',
    port: 0,
    strictPort: true,
  });

  expect(port).toBe(43210);
  expect(attemptedPorts).toEqual([0, 0]);
});

test('should inherit lastPort for port 0 and fall back to port 0 when occupied', async () => {
  const blocker = net.createServer();
  blocker.listen({ host: '127.0.0.1', port: 0 });
  await once(blocker, 'listening');
  const address = blocker.address();
  const targetPort = address && typeof address !== 'string' ? address.port : 0;

  let listenSpy: ReturnType<typeof rstest.spyOn> | undefined;

  try {
    listenSpy = rstest.spyOn(net.Server.prototype, 'listen');

    const fallback = await resolvePort(
      {
        server: {
          host: '127.0.0.1',
          port: 0,
          strictPort: true,
        },
      } as NormalizedConfig,
      targetPort,
    );

    expect(listenSpy).toHaveBeenNthCalledWith(1, {
      port: targetPort,
      host: '127.0.0.1',
    });
    expect(listenSpy).toHaveBeenNthCalledWith(2, {
      port: 0,
      host: '127.0.0.1',
    });
    expect(fallback.port).toBeGreaterThan(0);
    expect(fallback.port).not.toBe(targetPort);
    expect(fallback.portTip).toBeUndefined();

    listenSpy.mockRestore();
    listenSpy = undefined;

    await new Promise<void>((resolve) => blocker.close(() => resolve()));

    const inherited = await resolvePort(
      {
        server: {
          host: '127.0.0.1',
          port: 0,
          strictPort: true,
        },
      } as NormalizedConfig,
      targetPort,
    );
    expect(inherited.port).toBe(targetPort);
    expect(inherited.portTip).toBeUndefined();
  } finally {
    listenSpy?.mockRestore();
    if (blocker.listening) {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  }
});

test('should format routes correctly', () => {
  expect(
    formatRoutes(
      {
        index: 'src/index.ts',
        foo: 'src/index.ts',
        bar: 'src/index.ts',
      },
      '/',
      undefined,
      undefined,
    ),
  ).toEqual([
    {
      entryName: 'index',
      pathname: '/',
    },
    {
      entryName: 'foo',
      pathname: '/foo',
    },
    {
      entryName: 'bar',
      pathname: '/bar',
    },
  ]);

  expect(
    formatRoutes(
      {
        index: 'src/index.ts',
        foo: 'src/index.ts',
      },
      '/',
      '/hello',
      undefined,
    ),
  ).toEqual([
    {
      entryName: 'index',
      pathname: '/hello/',
    },
    {
      entryName: 'foo',
      pathname: '/hello/foo',
    },
  ]);

  expect(
    formatRoutes(
      {
        index: 'src/index.ts',
        foo: 'src/index.ts',
      },
      '/',
      '/hello/',
      undefined,
    ),
  ).toEqual([
    {
      entryName: 'index',
      pathname: '/hello/',
    },
    {
      entryName: 'foo',
      pathname: '/hello/foo',
    },
  ]);

  expect(
    formatRoutes(
      {
        foo: 'src/index.ts',
        bar: 'src/index.ts',
        index: 'src/index.ts',
      },
      '/',
      undefined,
      undefined,
    ),
  ).toEqual([
    {
      entryName: 'index',
      pathname: '/',
    },
    {
      entryName: 'foo',
      pathname: '/foo',
    },
    {
      entryName: 'bar',
      pathname: '/bar',
    },
  ]);

  expect(
    formatRoutes(
      {
        foo: 'src/index.ts',
      },
      '/',
      undefined,
      undefined,
    ),
  ).toEqual([
    {
      entryName: 'foo',
      pathname: '/foo',
    },
  ]);

  expect(
    formatRoutes(
      {
        index: 'src/index.ts',
        foo: 'src/index.ts',
        bar: 'src/index.ts',
      },
      '/',
      'html',
      undefined,
    ),
  ).toEqual([
    {
      entryName: 'index',
      pathname: '/html/',
    },
    {
      entryName: 'foo',
      pathname: '/html/foo',
    },
    {
      entryName: 'bar',
      pathname: '/html/bar',
    },
  ]);

  expect(
    formatRoutes(
      {
        index: 'src/index.ts',
      },
      '/',
      'html',
      'nested',
    ),
  ).toEqual([
    {
      entryName: 'index',
      pathname: '/html/index',
    },
  ]);
});

test('should handle URL path helpers correctly', () => {
  expect(joinUrlPath('', '')).toBe('');
  expect(joinUrlPath('', '/main')).toBe('/main');
  expect(joinUrlPath('/base', '')).toBe('/base');
  expect(joinUrlPath('/base', '/')).toBe('/base/');
  expect(joinUrlPath('/base', '/main')).toBe('/base/main');
  expect(joinUrlPath('/base/', '/main')).toBe('/base/main');

  expect(removeBasePath('/base', '/base')).toBe('/');
  expect(removeBasePath('/base?foo=1', '/base')).toBe('/?foo=1');
  expect(removeBasePath('/base#foo', '/base')).toBe('/#foo');
  expect(removeBasePath('/base/', '/base')).toBe('/');
  expect(removeBasePath('/base/foo', '/base')).toBe('/foo');
  expect(removeBasePath('/base/foo?foo=1', '/base')).toBe('/foo?foo=1');
  expect(removeBasePath('/baseball', '/base')).toBe('/baseball');

  expect(isUrlPathUnderBase('/base', '/base')).toBe(true);
  expect(isUrlPathUnderBase('/base/foo', '/base')).toBe(true);
  expect(isUrlPathUnderBase('/baseball', '/base')).toBe(false);
});

test('should print server URLs correctly', () => {
  let message: string | null;

  message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [
      {
        url: 'http://localhost:3000',
        label: 'local',
      },
      {
        url: 'http://192.168.0.1:3000/',
        label: 'network',
      },
    ],
    routes: [
      {
        entryName: 'index',
        pathname: '/',
      },
    ],
    cliShortcutsEnabled: true,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  local     http://localhost:3000/
      ➜  network   http://192.168.0.1:3000/"
  `);

  message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [
      {
        url: 'http://localhost:3000',
        label: 'local',
      },
      {
        url: 'http://192.168.0.1:3000/',
        label: 'network',
      },
    ],
    routes: [
      {
        entryName: 'index',
        pathname: '/',
      },
      {
        entryName: 'foo',
        pathname: '/html/foo',
      },
      {
        entryName: 'bar',
        pathname: '/bar',
      },
    ],
    cliShortcutsEnabled: true,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  local
      -  index    http://localhost:3000/
      -  foo      http://localhost:3000/html/foo
      -  bar      http://localhost:3000/bar

      ➜  network
      -  index    http://192.168.0.1:3000/
      -  foo      http://192.168.0.1:3000/html/foo
      -  bar      http://192.168.0.1:3000/bar"
  `);

  message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [],
    routes: [],
    cliShortcutsEnabled: true,
  });

  expect(message).toEqual(null);

  message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [
      {
        url: 'http://localhost:3000',
        label: 'local',
      },
      {
        url: 'http://192.168.0.1:3000/',
        label: 'network',
      },
    ],
    routes: [],
    fallbackPathname: '/foo',
    cliShortcutsEnabled: true,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  local     http://localhost:3000/foo/
      ➜  network   http://192.168.0.1:3000/foo/"
  `);
});

test('should resolve network interface names for server URLs', async () => {
  rstest.spyOn(os, 'networkInterfaces').mockReturnValue({
    lo: [createIpv4('127.0.0.1', true)],
    xray_tun: [createIpv4('192.0.2.10')],
    'Wi-Fi': [createIpv4('198.51.100.20')],
    duplicate: [createIpv4('198.51.100.20')],
  });

  await expect(
    getAddressUrls({
      host: '0.0.0.0',
      port: 3000,
      protocol: 'http',
    }),
  ).resolves.toEqual([localUrl, ...networkUrls]);

  await expect(
    getAddressUrls({
      host: '::',
      port: 3000,
      protocol: 'http',
    }),
  ).resolves.toEqual([localUrl, ...networkUrls]);

  await expect(
    getAddressUrls({
      host: 'example.com',
      port: 3000,
      protocol: 'http',
    }),
  ).resolves.toEqual([
    {
      label: 'Network:  ',
      url: 'http://example.com:3000',
    },
  ]);
});

test('should print network interface names for server URLs', () => {
  const message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [
      localUrl,
      ...networkUrls,
      {
        url: 'http://203.0.113.1:3000',
        label: 'Network:  ',
        name: 'vEthernet (WSL (Hyper-V firewall))',
      },
    ],
    routes: [
      {
        entryName: 'index',
        pathname: '/',
      },
    ],
    cliShortcutsEnabled: true,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  Local:    http://localhost:3000/
      ➜  Network:  http://192.0.2.10:3000/     (xray_tun)
      ➜  Network:  http://198.51.100.20:3000/  (Wi-Fi)
      ➜  Network:  http://203.0.113.1:3000/    (vEthernet (WSL (Hyp…)"
  `);
});

test('should omit a single network interface name', () => {
  const message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [localUrl, networkUrls[0]],
    routes: [
      {
        entryName: 'index',
        pathname: '/',
      },
    ],
    cliShortcutsEnabled: true,
  });

  expect(message).toBe(
    '  ➜  Local:    http://localhost:3000/\n  ➜  Network:  http://192.0.2.10:3000/',
  );
});

test('should group multiple routes by network interface name', () => {
  const message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: networkUrls,
    routes: [
      {
        entryName: 'index',
        pathname: '/',
      },
      {
        entryName: 'foo',
        pathname: '/foo',
      },
    ],
    cliShortcutsEnabled: true,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  Network (xray_tun):
      -  index    http://192.0.2.10:3000/
      -  foo      http://192.0.2.10:3000/foo

      ➜  Network (Wi-Fi):
      -  index    http://198.51.100.20:3000/
      -  foo      http://198.51.100.20:3000/foo"
  `);
});

test('should omit network interface names for custom server URLs', () => {
  const printUrls = rstest.fn(({ urls }: { urls: string[] }) => urls);
  const message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: networkUrls,
    routes: [],
    printUrls,
    cliShortcutsEnabled: true,
  });

  expect(message).toBe(
    '  ➜  Network:  http://192.0.2.10:3000\n  ➜  Network:  http://198.51.100.20:3000',
  );
  expect(message).not.toContain('xray_tun');
  expect(message).not.toContain('Wi-Fi');
});

test('should limit printed server routes correctly', () => {
  let message: string | null;

  message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [
      {
        url: 'http://localhost:3000',
        label: 'local',
      },
    ],
    routes: Array.from({ length: 12 }, (_, index) => ({
      entryName: `route${index}`,
      pathname: `/route${index}`,
    })),
    cliShortcutsEnabled: true,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  local
      -  route0    http://localhost:3000/route0
      -  route1    http://localhost:3000/route1
      -  route2    http://localhost:3000/route2
      -  route3    http://localhost:3000/route3
      -  route4    http://localhost:3000/route4
      -  route5    http://localhost:3000/route5
      -  route6    http://localhost:3000/route6
      -  route7    http://localhost:3000/route7
      -  route8    http://localhost:3000/route8
      -  route9    http://localhost:3000/route9
      ... 2 more entries, press u + enter to show all"
  `);

  message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [
      {
        url: 'http://localhost:3000',
        label: 'local',
      },
    ],
    routes: Array.from({ length: 12 }, (_, index) => ({
      entryName: `route${index}`,
      pathname: `/route${index}`,
    })),
    cliShortcutsEnabled: false,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  local
      -  route0    http://localhost:3000/route0
      -  route1    http://localhost:3000/route1
      -  route2    http://localhost:3000/route2
      -  route3    http://localhost:3000/route3
      -  route4    http://localhost:3000/route4
      -  route5    http://localhost:3000/route5
      -  route6    http://localhost:3000/route6
      -  route7    http://localhost:3000/route7
      -  route8    http://localhost:3000/route8
      -  route9    http://localhost:3000/route9
      ... 2 more entries, set server.printUrls.maxRoutes to show more
    "
  `);

  message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [
      {
        url: 'http://localhost:3000',
        label: 'local',
      },
    ],
    routes: [
      {
        entryName: 'index',
        pathname: '/',
      },
      {
        entryName: 'foo',
        pathname: '/foo',
      },
      {
        entryName: 'bar',
        pathname: '/bar',
      },
    ],
    printUrls: {
      maxRoutes: 2,
    },
    cliShortcutsEnabled: true,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  local
      -  index    http://localhost:3000/
      -  foo      http://localhost:3000/foo
      ... 1 more entries, press u + enter to show all"
  `);

  message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [
      {
        url: 'http://localhost:3000',
        label: 'local',
      },
    ],
    routes: [
      {
        entryName: 'index',
        pathname: '/',
      },
      {
        entryName: 'foo',
        pathname: '/foo',
      },
      {
        entryName: 'bar',
        pathname: '/bar',
      },
    ],
    printUrls: {
      maxRoutes: 2,
    },
    cliShortcutsEnabled: false,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  local
      -  index    http://localhost:3000/
      -  foo      http://localhost:3000/foo
      ... 1 more entries, set server.printUrls.maxRoutes to show more
    "
  `);

  message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [
      {
        url: 'http://localhost:3000',
        label: 'local',
      },
    ],
    routes: [
      {
        entryName: 'index',
        pathname: '/',
      },
      {
        entryName: 'foo',
        pathname: '/foo',
      },
    ],
    printUrls: {
      maxRoutes: 0,
    },
    cliShortcutsEnabled: true,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  local     http://localhost:3000"
  `);

  message = printServerURLs({
    port: 3000,
    protocol: 'http',
    logger,
    urls: [
      {
        url: 'http://localhost:3000',
        label: 'local',
      },
    ],
    routes: [
      {
        entryName: 'index',
        pathname: '/',
      },
      {
        entryName: 'foo',
        pathname: '/foo',
      },
      {
        entryName: 'bar',
        pathname: '/bar',
      },
    ],
    printUrls: {
      maxRoutes: 1,
    },
    showAllRoutes: true,
    cliShortcutsEnabled: true,
  });

  expect(message!).toMatchInlineSnapshot(`
    "  ➜  local
      -  index    http://localhost:3000/
      -  foo      http://localhost:3000/foo
      -  bar      http://localhost:3000/bar"
  `);
});

test('should use Http2SecureServer when https and proxy are both enabled', async () => {
  const middlewares = ((_: unknown, __: unknown, next: () => void) =>
    next()) as unknown as Connect.Server;

  const server = await createHttpServer({
    serverConfig: {
      https: {},
      proxy: {
        '/api': 'http://127.0.0.1:3001',
      },
    },
    middlewares,
  });

  expect(server.constructor.name).toBe('Http2SecureServer');
});

test('should queue HTTP requests until markReady is called', async () => {
  let handledCount = 0;
  const middlewares = ((
    _req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => {
    handledCount++;
    res.end('ok');
  }) as unknown as Connect.Server;

  const { httpServer, markReady } = await createGatedHttpServer({
    serverConfig: {},
    middlewares,
  });
  const terminate = getServerTerminator(httpServer);

  try {
    const port = await listenServer(httpServer, {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
    });

    const requestReceived = once(httpServer, 'request');
    const firstResponsePromise = fetch(`http://127.0.0.1:${port}`);
    await requestReceived;

    expect(handledCount).toBe(0);

    markReady();

    const firstResponse = await firstResponsePromise;
    expect(firstResponse.status).toBe(200);
    expect(await firstResponse.text()).toBe('ok');
    expect(handledCount).toBe(1);

    const secondResponse = await fetch(`http://127.0.0.1:${port}`);
    expect(secondResponse.status).toBe(200);
    expect(await secondResponse.text()).toBe('ok');
    expect(handledCount).toBe(2);
  } finally {
    await terminate();
  }
});

test('should destroy queued HTTP requests when closeGate is called', async () => {
  let handledCount = 0;
  const middlewares = ((
    _req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => {
    handledCount++;
    res.end('ok');
  }) as unknown as Connect.Server;

  const { httpServer, markReady, closeGate } = await createGatedHttpServer({
    serverConfig: {},
    middlewares,
  });
  const terminate = getServerTerminator(httpServer);

  try {
    const port = await listenServer(httpServer, {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
    });

    const requestReceived = once(httpServer, 'request');
    const responsePromise = fetch(`http://127.0.0.1:${port}`);
    await requestReceived;

    closeGate();
    markReady();

    await expect(responsePromise).rejects.toThrow();
    expect(handledCount).toBe(0);
  } finally {
    await terminate();
  }
});

const waitForUpgradePacket = (server: net.Server) =>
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

test('should buffer upgrade requests with head bytes for both pre-registered and late listeners', async () => {
  const middlewares = ((
    _req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => {
    res.end('ok');
  }) as unknown as Connect.Server;

  const { httpServer, markReady } = await createGatedHttpServer({
    serverConfig: {},
    middlewares,
  });
  const terminate = getServerTerminator(httpServer);

  let clientSocket: net.Socket | undefined;
  try {
    const port = await listenServer(httpServer, {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
    });

    const callOrder: string[] = [];
    httpServer.on('upgrade', () => {
      callOrder.push('early');
    });

    const upgradeQueued = waitForUpgradePacket(httpServer);
    clientSocket = net.connect({ host: '127.0.0.1', port });
    await once(clientSocket, 'connect');
    clientSocket.write(
      'GET /ws HTTP/1.1\r\n' +
        'Host: 127.0.0.1\r\n' +
        'Connection: Upgrade\r\n' +
        'Upgrade: websocket\r\n' +
        '\r\n' +
        'payload',
    );
    await upgradeQueued;

    // Pre-registered listeners must not run before `markReady` is called.
    expect(callOrder).toEqual([]);

    let capturedHead = '';
    const responsePromise = new Promise<string>((resolve) => {
      clientSocket!.once('data', (chunk) => resolve(chunk.toString()));
    });

    httpServer.on(
      'upgrade',
      (_req: http.IncomingMessage, socket: net.Socket, head: Buffer) => {
        callOrder.push('late');
        capturedHead = head.toString();
        socket.write(
          'HTTP/1.1 101 Switching Protocols\r\n' +
            'Upgrade: websocket\r\n' +
            'Connection: Upgrade\r\n' +
            '\r\n',
        );
        socket.end();
      },
    );

    markReady();

    expect(Object.hasOwn(httpServer, 'emit')).toBe(false);
    expect(httpServer.listenerCount('upgrade')).toBe(2);
    expect(callOrder).toEqual(['early', 'late']);
    expect(capturedHead).toBe('payload');
    expect(await responsePromise).toContain('101 Switching Protocols');
  } finally {
    clientSocket?.destroy();
    await terminate();
  }
});

test('should destroy queued upgrade sockets when no upgrade listener is registered or closeGate is called', async () => {
  const middlewares = ((
    _req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => {
    res.end('ok');
  }) as unknown as Connect.Server;

  for (const mode of ['markReady', 'closeGate'] as const) {
    const { httpServer, markReady, closeGate } = await createGatedHttpServer({
      serverConfig: {},
      middlewares,
    });
    const terminate = getServerTerminator(httpServer);

    let clientSocket: net.Socket | undefined;
    try {
      const port = await listenServer(httpServer, {
        host: '127.0.0.1',
        port: 0,
        strictPort: false,
      });

      const upgradeQueued = waitForUpgradePacket(httpServer);
      clientSocket = net.connect({ host: '127.0.0.1', port });
      await once(clientSocket, 'connect');
      const socketClosed = once(clientSocket, 'close');
      clientSocket.write(
        'GET /ws HTTP/1.1\r\n' +
          'Host: 127.0.0.1\r\n' +
          'Connection: Upgrade\r\n' +
          'Upgrade: websocket\r\n' +
          '\r\n',
      );
      await upgradeQueued;

      if (mode === 'markReady') {
        markReady();
      } else {
        closeGate();
      }

      await socketClosed;
      expect(Object.hasOwn(httpServer, 'emit')).toBe(false);
      expect(httpServer.listenerCount('upgrade')).toBe(0);
    } finally {
      clientSocket?.destroy();
      await terminate();
    }
  }
});

test('should close an already-listening server via getServerTerminator', async () => {
  const server = http.createServer();
  server.listen({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');

  try {
    expect(server.listening).toBe(true);
    const terminate = getServerTerminator(server);
    await terminate();
    expect(server.listening).toBe(false);
  } finally {
    if (server.listening) {
      server.close();
    }
  }
});

test('should match local origins correctly', () => {
  expect(defaultAllowedOrigins.test('http://localhost:3000')).toBeTruthy();
  expect(defaultAllowedOrigins.test('http://foo.localhost:3000')).toBeTruthy();
  expect(defaultAllowedOrigins.test('http://127.0.0.1:3000')).toBeTruthy();
  expect(defaultAllowedOrigins.test('http://[::1]:3000')).toBeTruthy();

  // HTTPS protocols
  expect(defaultAllowedOrigins.test('https://localhost:3000')).toBeTruthy();
  expect(defaultAllowedOrigins.test('https://127.0.0.1:8080')).toBeTruthy();
  expect(defaultAllowedOrigins.test('https://foo.localhost:3000')).toBeTruthy();
  expect(defaultAllowedOrigins.test('https://[::1]:3000')).toBeTruthy();

  // Without port
  expect(defaultAllowedOrigins.test('http://localhost')).toBeTruthy();
  expect(defaultAllowedOrigins.test('https://127.0.0.1')).toBeTruthy();
  expect(defaultAllowedOrigins.test('http://[::1]')).toBeTruthy();

  // Multi-level subdomains
  expect(
    defaultAllowedOrigins.test('http://test.dev.localhost:8000'),
  ).toBeTruthy();

  // High port
  expect(defaultAllowedOrigins.test('http://localhost:65535')).toBeTruthy();

  // Invalid cases
  expect(defaultAllowedOrigins.test('http://example.com')).toBeFalsy();
  expect(defaultAllowedOrigins.test('http://192.168.1.1:3000')).toBeFalsy();
  expect(defaultAllowedOrigins.test('ftp://localhost:21')).toBeFalsy();
  expect(defaultAllowedOrigins.test('localhost')).toBeFalsy(); //
});
