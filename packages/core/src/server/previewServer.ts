import { once } from 'node:events';
import fs from 'node:fs';
import type { AddressInfo, Server, Socket } from 'node:net';
import { constants } from 'node:zlib';
import { color } from '../helpers';
import { isVerbose } from '../logger';
import type {
  InternalContext,
  NormalizedConfig,
  PreviewOptions,
} from '../types';
import { createAssetsMiddleware } from './assets-middleware/middleware';
import { isCliShortcutsEnabled, setupCliShortcuts } from './cliShortcuts';
import {
  registerCleanup,
  removeCleanup,
  setupGracefulShutdown,
} from './gracefulShutdown';
import { gzipMiddleware } from './gzipMiddleware';
import {
  getAddressUrls,
  getRoutes,
  getServerTerminator,
  isServingAssets,
  printServerURLs,
  type RsbuildServerBase,
  type StartPreviewServerResult,
} from './helper';
import { historyApiFallbackMiddleware } from './historyApiFallback';
import { createHttpServer } from './httpServer';
import { createHostCheckMiddleware, withHostCheck } from './hostCheck';
import {
  faviconFallbackMiddleware,
  getBaseUrlMiddleware,
  getHtmlCompletionMiddleware,
  getHtmlFallbackMiddleware,
  getRequestLoggerMiddleware,
  notFoundMiddleware,
  optionsFallbackMiddleware,
} from './middlewares';
import { open } from './open';
import { getPublicPathnames } from './publicPathnames';
import { createProxyMiddleware } from './proxy';
import { applyServerSetup } from './serverSetup';

export type RsbuildPreviewServer = RsbuildServerBase;

async function listenPreviewServer(
  server: Server,
  { host, port, strictPort }: NormalizedConfig['server'],
): Promise<number> {
  const maxAttempts = 21;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      server.listen({ host, port: Number(port) + attempt });
      await once(server, 'listening');
      return (server.address() as AddressInfo).port;
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== 'EADDRINUSE' ||
        port === 0
      ) {
        throw error;
      }
      if (strictPort) {
        throw new Error(
          `${color.dim('[rsbuild:server]')} Port ${color.yellow(port)} is occupied, please choose another one.`,
          { cause: error },
        );
      }
    }
  }

  throw new Error(
    `${color.dim('[rsbuild:server]')} Failed to find an available port after ${maxAttempts} attempts, starting from ${color.yellow(port)}.`,
  );
}

export async function startPreviewServer(
  context: InternalContext,
  config: NormalizedConfig,
  { getPortSilently }: PreviewOptions = {},
): Promise<StartPreviewServerResult> {
  const { logger } = context;
  const { connect } = await import(
    /* rspackChunkName: "connect-next" */ 'connect-next'
  );
  const middlewares = connect();

  const serverConfig = config.server;
  const { host, headers, proxy, historyApiFallback, compress, base, cors } =
    serverConfig;
  const allowedHosts =
    serverConfig.allowedHosts === true
      ? undefined
      : [...serverConfig.allowedHosts, host];

  // Validate before server.setup and plugin hooks can register middleware.
  if (allowedHosts) {
    middlewares.use(createHostCheckMiddleware(allowedHosts));
  }

  const assetPrefixes = context.environmentList.map(
    (environment) => environment.config.output.assetPrefix,
  );
  context.publicPathnames = getPublicPathnames(assetPrefixes, base);

  const isHttps = Boolean(serverConfig.https);
  const protocol = isHttps ? 'https' : 'http';
  const routes = getRoutes(context);
  const cliShortcutsEnabled = isCliShortcutsEnabled(config);

  const httpServer = await createHttpServer({
    serverConfig,
    middlewares,
  });

  const cleanupGracefulShutdown = setupGracefulShutdown();
  const serverTerminator = getServerTerminator(httpServer);

  let closingPromise: Promise<void> | null = null;
  let cleanupCliShortcuts: (() => void) | undefined;

  const closeServer = async () => {
    if (!closingPromise) {
      closingPromise = (async () => {
        // ensure closeServer is only called once
        removeCleanup(closeServer);
        cleanupGracefulShutdown();
        cleanupCliShortcuts?.();
        await serverTerminator();
        await context.hooks.onClosePreviewServer.callBatch();
      })();
    }
    return closingPromise;
  };

  // Reserve the port for setup without serving a partially configured middleware stack.
  const rejectConnection = (socket: Socket) => socket.destroy();
  httpServer.prependListener('connection', rejectConnection);

  try {
    const port = await listenPreviewServer(httpServer, serverConfig);
    const urls = await getAddressUrls({ protocol, port, host });

    const printUrls = (options?: { showAllRoutes?: boolean }) =>
      printServerURLs({
        urls,
        port,
        routes,
        protocol,
        printUrls: serverConfig.printUrls,
        showAllRoutes: options?.showAllRoutes,
        cliShortcutsEnabled,
        originalConfig: context.originalConfig,
        logger,
      });

    const openPage = async () => {
      return open({
        port,
        routes,
        config,
        protocol,
        clearCache: true,
        logger,
      });
    };

    const previewServer: RsbuildPreviewServer = {
      httpServer,
      port,
      middlewares,
      close: closeServer,
      printUrls,
      open: openPage,
    };

    const postSetupCallbacks = await applyServerSetup(serverConfig.setup, {
      action: 'preview',
      server: previewServer,
      environments: context.environments,
    });

    await context.hooks.onBeforeStartPreviewServer.callBatch({
      server: previewServer,
      environments: context.environments,
    });

    const servedEnvironments = context.environmentList.filter((environment) =>
      isServingAssets(environment.config),
    );
    const assetsMiddleware = createAssetsMiddleware(
      context,
      {
        waitForAssets: (callback) => callback(),
        waitForBuild: (callback) => callback(),
      },
      fs,
    );
    const htmlMiddlewareOptions = {
      assetsMiddleware,
      distPaths: [
        ...new Set(
          servedEnvironments.map((environment) => environment.distPath),
        ),
      ],
      outputFileSystem: fs,
    };

    if (isVerbose(logger)) {
      middlewares.use(getRequestLoggerMiddleware(logger));
    }

    if (cors) {
      const { default: corsMiddleware } = await import(
        /* rspackChunkName: "cors" */ 'cors'
      );
      middlewares.use(corsMiddleware(typeof cors === 'boolean' ? {} : cors));
    }

    // apply `server.headers` option
    // `server.headers` can override `server.cors`
    if (headers) {
      middlewares.use((_req, res, next) => {
        for (const [key, value] of Object.entries(headers)) {
          res.setHeader(key, value);
        }
        next();
      });
    }

    // Apply proxy middleware
    // each proxy configuration creates its own middleware instance
    if (proxy) {
      const { middlewares: proxyMiddlewares, upgrade } =
        await createProxyMiddleware(proxy, logger);

      for (const middleware of proxyMiddlewares) {
        middlewares.use(middleware);
      }

      httpServer.on(
        'upgrade',
        allowedHosts ? withHostCheck(upgrade, allowedHosts) : upgrade,
      );
    }

    // compression is placed after proxy middleware to avoid breaking SSE (Server-Sent Events),
    // but before other middlewares to ensure responses are properly compressed
    if (compress) {
      middlewares.use(
        gzipMiddleware({
          // simulates the common gzip compression rates
          level: constants.Z_DEFAULT_COMPRESSION,
          ...(typeof compress === 'object' ? compress : undefined),
        }),
      );
    }

    if (base && base !== '/') {
      middlewares.use(getBaseUrlMiddleware({ base }));
    }

    middlewares.use(assetsMiddleware);
    middlewares.use(getHtmlCompletionMiddleware(htmlMiddlewareOptions));

    if (historyApiFallback) {
      middlewares.use(
        historyApiFallbackMiddleware(
          logger,
          historyApiFallback === true ? {} : historyApiFallback,
        ),
      );

      // ensure fallback request can be handled by the built asset middleware
      middlewares.use(assetsMiddleware);
    }

    for (const callback of postSetupCallbacks) {
      await callback();
    }

    if (serverConfig.htmlFallback) {
      middlewares.use(
        getHtmlFallbackMiddleware({
          ...htmlMiddlewareOptions,
          logger,
        }),
      );
    }

    middlewares.use(faviconFallbackMiddleware);
    middlewares.use(optionsFallbackMiddleware);
    middlewares.use(notFoundMiddleware);

    httpServer.removeListener('connection', rejectConnection);

    await context.hooks.onAfterStartPreviewServer.callBatch({
      port,
      routes,
      environments: context.environments,
    });

    registerCleanup(closeServer);
    printUrls();

    if (cliShortcutsEnabled) {
      const shortcutsOptions =
        typeof config.dev.cliShortcuts === 'boolean'
          ? {}
          : config.dev.cliShortcuts;

      cleanupCliShortcuts = await setupCliShortcuts({
        openPage,
        closeServer,
        printUrls,
        help: shortcutsOptions.help,
        customShortcuts: shortcutsOptions.custom,
        logger,
      });
    }

    if (
      !getPortSilently &&
      serverConfig.port !== 0 &&
      port !== serverConfig.port
    ) {
      logger.info(
        `port ${serverConfig.port} is in use, ${color.yellow(`using port ${port}.`)}`,
      );
    }

    return {
      port,
      urls: urls.map((item) => item.url),
      server: previewServer,
    };
  } catch (error) {
    try {
      await closeServer();
    } catch (closeError) {
      logger.error('Failed to close preview server after startup error.');
      logger.error(closeError);
    }
    throw error;
  }
}
