import fs from 'node:fs';
import { constants } from 'node:zlib';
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
  getPortTip,
  getRoutes,
  getServerTerminator,
  isServingAssets,
  listenServer,
  printServerURLs,
  type RsbuildServerBase,
  type StartPreviewServerResult,
  type UpgradeEvent,
} from './helper';
import { historyApiFallbackMiddleware } from './historyApiFallback';
import { createGatedHttpServer } from './httpServer';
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

  const { httpServer, markReady, closeGate } = await createGatedHttpServer({
    serverConfig,
    middlewares,
  });
  const serverTerminator = getServerTerminator(httpServer);

  let port: number;
  try {
    port = await listenServer(httpServer, {
      host,
      port: serverConfig.port,
      strictPort: serverConfig.strictPort,
    });
  } catch (error) {
    closeGate();
    throw error;
  }
  const portTip = getPortTip(serverConfig.port, port);

  const assetPrefixes = context.environmentList.map(
    (environment) => environment.config.output.assetPrefix,
  );
  context.publicPathnames = getPublicPathnames(assetPrefixes, base);

  const isHttps = Boolean(serverConfig.https);
  const protocol = isHttps ? 'https' : 'http';
  const routes = getRoutes(context);
  let urls: Awaited<ReturnType<typeof getAddressUrls>> = [];
  const cliShortcutsEnabled = isCliShortcutsEnabled(config);

  const cleanupGracefulShutdown = setupGracefulShutdown();

  let closingPromise: Promise<void> | null = null;
  let cleanupCliShortcuts: (() => void) | undefined;

  const closeServer = async () => {
    if (!closingPromise) {
      closingPromise = (async () => {
        // ensure closeServer is only called once
        closeGate();
        removeCleanup(closeServer);
        cleanupGracefulShutdown();
        cleanupCliShortcuts?.();
        await serverTerminator();
        await context.hooks.onClosePreviewServer.callBatch();
      })();
    }
    return closingPromise;
  };
  registerCleanup(closeServer);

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

  try {
    urls = await getAddressUrls({ protocol, port, host });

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
    let proxyUpgrade: UpgradeEvent | undefined;
    if (proxy) {
      const { middlewares: proxyMiddlewares, upgrade } =
        await createProxyMiddleware(proxy, logger);

      for (const middleware of proxyMiddlewares) {
        middlewares.use(middleware);
      }

      proxyUpgrade = allowedHosts
        ? withHostCheck(upgrade, allowedHosts)
        : upgrade;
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

    if (proxyUpgrade) {
      httpServer.on('upgrade', proxyUpgrade);
    }
    markReady();

    await context.hooks.onAfterStartPreviewServer.callBatch({
      port,
      routes,
      environments: context.environments,
    });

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

    if (!getPortSilently && portTip) {
      logger.info(portTip);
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
