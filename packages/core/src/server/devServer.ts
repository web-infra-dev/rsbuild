import { once } from 'node:events';
import type { Server } from 'node:http';
import type { Http2SecureServer } from 'node:http2';
import type { WebSocket } from 'ws';
import { color, pick } from '../helpers';
import {
  getPublicPathFromCompiler,
  isMultiCompiler,
} from '../helpers/compiler';
import { requestRestart, watchFilesForRestart } from '../restart';
import type {
  CreateCompiler,
  CreateDevServerOptions,
  EnvironmentAPI,
  InternalContext,
  NormalizedConfig,
} from '../types';
import { BuildManager } from './buildManager';
import { isCliShortcutsEnabled, setupCliShortcuts } from './cliShortcuts';
import { createCompileState } from './compileState';
import {
  type GetDevMiddlewaresResult,
  getDevMiddlewares,
} from './devMiddlewares';
import {
  type BundleCache,
  createCacheableFunction,
  getTransformedHtml,
  loadBundle,
} from './environment';
import {
  registerCleanup,
  removeCleanup,
  setupGracefulShutdown,
} from './gracefulShutdown';
import {
  getAddressUrls,
  getPortTip,
  getRoutes,
  getServerTerminator,
  listenServer,
  printServerURLs,
  type RsbuildServerBase,
  resolvePort,
  type StartDevServerResult,
} from './helper';
import {
  createGatedHttpServer,
  createHttpServer,
  type GatedHttpServer,
} from './httpServer';
import { createHostCheckMiddleware, withHostCheck } from './hostCheck';
import { notFoundMiddleware, optionsFallbackMiddleware } from './middlewares';
import { open } from './open';
import { getPublicPathnames } from './publicPathnames';
import { applyServerSetup } from './serverSetup';
import type { ServerMessage } from './socketServer';
import { setupWatchFiles, type WatchFilesResult } from './watchFiles';

type HTTPServer = Server | Http2SecureServer;

type ExtractSocketMessageData<T extends ServerMessage['type']> =
  'data' extends keyof Extract<ServerMessage, { type: T }>
    ? Extract<ServerMessage, { type: T }>['data']
    : undefined;

export type HotSend = <T extends ServerMessage['type']>(
  type: T,
  data?: ExtractSocketMessageData<T>,
) => void;

export type HotClient = {
  /** Send an HMR message to this connection only. */
  send: HotSend;
};

type HotConnectCallback = (client: HotClient) => void | Promise<void>;

export type HotOnConnect = (callback: HotConnectCallback) => () => void;

type HotEventCallback<Data = any> = (
  data: Data,
  client: HotClient,
) => void | Promise<void>;

export type HotOn = <Data = any>(
  event: string,
  callback: HotEventCallback<Data>,
) => () => void;

export type RsbuildDevServer = RsbuildServerBase & {
  /**
   * Notifies Rsbuild that the custom server has successfully started.
   * Rsbuild will trigger the `onAfterStartDevServer` hook at this stage.
   */
  afterListen: () => Promise<void>;
  /**
   * Activate socket connection.
   * This ensures that HMR works properly.
   */
  connectWebSocket: (options: { server: HTTPServer }) => void;
  /**
   * Environment API of Rsbuild server.
   */
  environments: EnvironmentAPI;
  /**
   * Start listening on the Rsbuild dev server.
   * Do not call this method if you are using a custom server.
   */
  listen: () => Promise<StartDevServerResult>;
  /**
   * Allows middleware to send some message to HMR client, and then the HMR
   * client will take different actions depending on the message type.
   * - `full-reload`: The page will reload.
   * - `static-changed`: Alias of `full-reload` for backward compatibility.
   * - `custom`: Send custom messages via `custom` type with optional data to the browser and handle them via HMR events.
   */
  sockWrite: HotSend;
};

export async function createDevServer<
  Options extends {
    context: InternalContext;
    eagerListen?: boolean;
  },
>(
  options: Options,
  createCompiler: CreateCompiler,
  config: NormalizedConfig,
  devServerOptions: CreateDevServerOptions = {},
): Promise<RsbuildDevServer> {
  const { getPortSilently, runCompile = true } = devServerOptions;
  const restartContext = {
    action: 'dev' as const,
    options: pick(devServerOptions, ['getPortSilently']),
  };
  const { context, eagerListen = false } = options;
  const { logger } = context;
  logger.debug('create dev server');

  const { middlewareMode, host } = config.server;
  if (eagerListen && middlewareMode) {
    throw new Error(
      `${color.dim('[rsbuild:server]')} Can not listen dev server as ` +
        `${color.yellow('server.middlewareMode')} is enabled.`,
    );
  }

  const { connect } = await import(
    /* rspackChunkName: "connect-next" */ 'connect-next'
  );
  const middlewares = connect();
  const allowedHosts =
    config.server.allowedHosts === true
      ? undefined
      : [...config.server.allowedHosts, host];

  // Validate before server.setup and plugin hooks can register middleware.
  if (allowedHosts) {
    middlewares.use(createHostCheckMiddleware(allowedHosts));
  }

  const isDynamicPort = config.server.port === 0;
  const lastPort = isDynamicPort
    ? context.restartManager.inheritPort(devServerOptions)
    : undefined;

  let gatedServer: GatedHttpServer | undefined;
  let serverTerminator: (() => Promise<void>) | undefined;
  let httpServer: HTTPServer | null;
  let port: number;
  let portTip: string | undefined;

  if (eagerListen) {
    gatedServer = await createGatedHttpServer({
      serverConfig: config.server,
      middlewares,
    });
    httpServer = gatedServer.httpServer;
    serverTerminator = getServerTerminator(httpServer);

    try {
      port = await listenServer(httpServer, {
        host,
        port: config.server.port,
        strictPort: config.server.strictPort,
        lastPort,
      });
    } catch (error) {
      gatedServer.closeGate();
      throw error;
    }

    portTip = getPortTip(config.server.port, port);
  } else {
    httpServer = middlewareMode
      ? null
      : await createHttpServer({
          serverConfig: config.server,
          middlewares,
        });
    ({ port, portTip } = await resolvePort(config, lastPort));
  }

  if (isDynamicPort) {
    context.restartManager.setPort(port);
  }
  const isHttps = Boolean(config.server.https);
  const routes = getRoutes(context);

  // SSR or backend-integrated apps may not generate HTML upfront. In that case,
  // keep printing the dev server base URL for web targets so users still get
  // a meaningful address, while node targets stay silent.
  const fallbackPathname =
    routes.length === 0 &&
    context.environmentList.some((item) => item.config.output.target === 'web')
      ? config.server.base
      : undefined;

  context.devServer = {
    hostname: host,
    port,
    https: isHttps,
  };

  const compileState = createCompileState(context.environmentList.length);
  let bundleCaches: BundleCache[] | undefined = context.environmentList.map(
    () => new Map(),
  );
  let hotConnectCallbacks: Map<string, Set<HotConnectCallback>> | undefined =
    new Map();
  // token -> event -> callbacks
  let hotEventCallbacks:
    Map<string, Map<string, Set<HotEventCallback>>> | undefined = new Map();
  // Reuse the same client object for a socket across `onConnect` and `on`
  const hotClients = new WeakMap<WebSocket, HotClient>();
  const getHotClient = (socket: WebSocket): HotClient => {
    let client = hotClients.get(socket);
    if (!client) {
      client = { send: createHotSend(socket) };
      hotClients.set(socket, client);
    }
    return client;
  };
  const runHotCallbacks = <T extends (...args: any[]) => unknown>(
    callbacks: Set<T>,
    ...args: Parameters<T>
  ) => {
    for (const callback of [...callbacks]) {
      try {
        Promise.resolve(callback(...args)).catch((error: unknown) => {
          logger.error(error);
        });
      } catch (error) {
        logger.error(error);
      }
    }
  };

  const startCompile: () => Promise<BuildManager> = async () => {
    const compiler = await createCompiler();

    if (!compiler) {
      throw new Error(
        `${color.dim('[rsbuild:server]')} Failed to get compiler instance.`,
      );
    }

    const publicPaths = isMultiCompiler(compiler)
      ? compiler.compilers.map(getPublicPathFromCompiler)
      : [getPublicPathFromCompiler(compiler)];

    context.publicPathnames = getPublicPathnames(
      publicPaths,
      config.server.base,
    );

    const hookOptions = {
      name: 'rsbuild:environment-api',
      // Reset API state before user watchRun hooks can read stale environment stats.
      stage: -10000,
    };
    if (isMultiCompiler(compiler)) {
      compiler.compilers.forEach((compiler, index) => {
        compiler.hooks.watchRun.tap(hookOptions, () => {
          compileState.reset(index);
        });
        compiler.hooks.done.tap(hookOptions, (stats) => {
          compileState.done(index, stats);
        });
      });
    } else {
      compiler.hooks.watchRun.tap(hookOptions, () => {
        compileState.reset(0);
      });
      compiler.hooks.done.tap(hookOptions, (stats) => {
        compileState.done(0, stats);
      });
    }

    const buildManager = new BuildManager({
      context,
      config,
      compiler,
      resolvedPort: port,
      onSocketConnect: (socket, token) => {
        const callbacks = hotConnectCallbacks?.get(token);
        if (callbacks?.size) {
          runHotCallbacks(callbacks, getHotClient(socket));
        }
      },
      onSocketCustomMessage: (socket, token, event, data) => {
        const callbacks = hotEventCallbacks?.get(token)?.get(event);
        if (callbacks?.size) {
          runHotCallbacks(callbacks, data, getHotClient(socket));
        }
      },
    });

    await buildManager.init();

    return buildManager;
  };

  const protocol = isHttps ? 'https' : 'http';
  let urls: Awaited<ReturnType<typeof getAddressUrls>> = [];

  const cliShortcutsEnabled = isCliShortcutsEnabled(config);

  const printUrls = (options?: { showAllRoutes?: boolean }) =>
    printServerURLs({
      urls,
      port,
      routes,
      protocol,
      printUrls: config.server.printUrls,
      fallbackPathname,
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

  const state: {
    fileWatcher?: WatchFilesResult;
    restartWatcher?: WatchFilesResult;
    devMiddlewares?: GetDevMiddlewaresResult;
    buildManager?: BuildManager;
  } = {};
  let webSocketServers: Set<HTTPServer> | undefined = new Set();

  // Detach upgrade listeners so external servers do not retain closed compilers.
  const removeWebSocketListeners = () => {
    const onUpgrade = state.devMiddlewares?.onUpgrade;
    if (onUpgrade && webSocketServers) {
      for (const server of webSocketServers) {
        server.removeListener('upgrade', onUpgrade);
      }
    }
    webSocketServers = undefined;
  };

  const cleanupGracefulShutdown = middlewareMode
    ? null
    : setupGracefulShutdown();

  let closingPromise: Promise<void> | undefined;
  let unregisterRestart: (() => void) | undefined;

  // Keep the restart watcher active when closing server resources,
  // so failed restarts can be retried.
  const closeServerResources = () => {
    if (closingPromise) {
      return closingPromise;
    }

    // Prevent new subscriptions during and after shutdown.
    hotConnectCallbacks = undefined;
    hotEventCallbacks = undefined;
    gatedServer?.closeGate();
    compileState.close();
    if (bundleCaches) {
      for (const cache of bundleCaches) {
        cache.clear();
      }
      bundleCaches = undefined;
    }
    removeWebSocketListeners();
    unregisterRestart?.();
    unregisterRestart = undefined;

    closingPromise = (async () => {
      removeCleanup(closeServer);
      cleanupGracefulShutdown?.();
      try {
        await context.hooks.onCloseDevServer.callBatch();
      } finally {
        await Promise.all([
          serverTerminator?.(),
          state.buildManager?.close(),
          state.fileWatcher?.close(),
        ]);
      }
    })();

    return closingPromise;
  };

  // Fully close the server and its restart watcher.
  const closeServer = async () => {
    await state.restartWatcher?.close();
    await closeServerResources();
  };

  // Request a manual restart and close the old watcher only after it succeeds.
  const restartServer = async () => {
    const restarted = await requestRestart({
      restartContext,
      clear: false,
      logger,
      restartManager: context.restartManager,
    });

    if (restarted) {
      await state.restartWatcher?.close();
    }

    return restarted;
  };

  if (!middlewareMode) {
    registerCleanup(closeServer);
  }

  const beforeCreateCompiler = async () => {
    printUrls();

    if (cliShortcutsEnabled) {
      const shortcutsOptions =
        typeof config.dev.cliShortcuts === 'boolean'
          ? {}
          : config.dev.cliShortcuts;

      const cleanup = await setupCliShortcuts({
        openPage,
        closeServer,
        printUrls,
        restartServer: context.restartManager.canRestart
          ? restartServer
          : undefined,
        help: shortcutsOptions.help,
        customShortcuts: shortcutsOptions.custom,
        logger,
      });
      context.hooks.onCloseDevServer.tapOnce(cleanup);
    }

    if (!getPortSilently && portTip) {
      logger.info(portTip);
    }
  };

  const cacheableLoadBundle = createCacheableFunction(loadBundle);
  const cacheableTransformedHtml = createCacheableFunction<string>(
    (_stats, entryName, utils) => getTransformedHtml(entryName, utils),
  );

  const environmentAPI: EnvironmentAPI = {};
  const createHotSend =
    (target?: string | WebSocket): HotSend =>
    (type, data) =>
      state.buildManager?.socketServer.sendMessage(
        {
          type,
          data,
        } as ServerMessage,
        target,
      );

  const getErrorMsg = (method: string) =>
    `${color.dim('[rsbuild:server]')} Can not call ` +
    `${color.yellow(method)} when ` +
    `${color.yellow('runCompile')} is false`;

  context.environmentList.forEach((environment, index) => {
    const { webSocketToken } = environment;
    const loadReusableBundle = createCacheableFunction((stats, name, utils) => {
      const cache = bundleCaches?.[index];
      if (!cache) {
        throw new Error('[rsbuild:server] The dev server has been closed.');
      }
      return loadBundle(stats, name, utils, cache);
    });

    environmentAPI[environment.name] = {
      context: environment,
      hot: {
        send: createHotSend(webSocketToken),
        onConnect: (callback) => {
          if (!runCompile) {
            throw new Error(getErrorMsg('hot.onConnect'));
          }
          if (!hotConnectCallbacks) {
            return () => {};
          }

          let callbacks = hotConnectCallbacks.get(webSocketToken);
          if (!callbacks) {
            callbacks = new Set();
            hotConnectCallbacks.set(webSocketToken, callbacks);
          }
          callbacks.add(callback);

          return () => {
            hotConnectCallbacks?.get(webSocketToken)?.delete(callback);
          };
        },
        on: (event, callback) => {
          if (!runCompile) {
            throw new Error(getErrorMsg('hot.on'));
          }
          if (!hotEventCallbacks) {
            return () => {};
          }

          let events = hotEventCallbacks.get(webSocketToken);
          if (!events) {
            events = new Map();
            hotEventCallbacks.set(webSocketToken, events);
          }
          let callbacks = events.get(event);
          if (!callbacks) {
            callbacks = new Set();
            events.set(event, callbacks);
          }
          callbacks.add(callback);

          return () => {
            hotEventCallbacks
              ?.get(webSocketToken)
              ?.get(event)
              ?.delete(callback);
          };
        },
      },
      getStats: async () => {
        if (!state.buildManager) {
          throw new Error(getErrorMsg('getStats'));
        }
        return compileState.wait(index);
      },
      loadBundle: async <T>(
        entryName: string,
        options?: { reuse?: boolean },
      ) => {
        if (!state.buildManager) {
          throw new Error(getErrorMsg('loadBundle'));
        }
        const utils = {
          readFileSync: state.buildManager.readFileSync,
          environment,
        };
        let stats = await compileState.wait(index);
        if (!options?.reuse) {
          return cacheableLoadBundle(stats, entryName, utils) as T;
        }
        // An older evaluation may finish after a newer watch build.
        while (true) {
          const result = await loadReusableBundle(stats, entryName, utils);
          const latest = await compileState.wait(index);
          if (latest === stats) {
            return result as T;
          }
          stats = latest;
        }
      },
      getTransformedHtml: async (entryName: string) => {
        if (!state.buildManager) {
          throw new Error(getErrorMsg('getTransformedHtml'));
        }
        const stats = await compileState.wait(index);
        return cacheableTransformedHtml(stats, entryName, {
          readFileSync: state.buildManager.readFileSync,
          environment,
        });
      },
    };
  });

  const sockWrite = createHotSend();

  const devServer: RsbuildDevServer = {
    port,
    middlewares,
    environments: environmentAPI,
    httpServer,
    sockWrite,
    listen: async () => {
      if (!httpServer) {
        throw new Error(
          `${color.dim('[rsbuild:server]')} Can not listen dev server as ` +
            `${color.yellow('server.middlewareMode')} is enabled.`,
        );
      }

      logger.debug('listen dev server');

      try {
        if (!gatedServer) {
          serverTerminator = getServerTerminator(httpServer);

          httpServer.listen({
            host,
            port,
          });
          await once(httpServer, 'listening');
        }

        // OPTIONS request fallback middleware
        // Should register this middleware as the last
        // see: https://github.com/web-infra-dev/rsbuild/pull/2867
        middlewares.use(optionsFallbackMiddleware);

        // 404 fallback middleware should be the last middleware
        middlewares.use(notFoundMiddleware);

        devServer.connectWebSocket({ server: httpServer });
        gatedServer?.markReady();

        logger.debug('listen dev server done');

        await devServer.afterListen();

        return {
          port,
          urls: urls.map((item) => item.url),
          server: devServer,
        };
      } catch (error) {
        try {
          await closeServer();
        } catch (closeError) {
          logger.error('Failed to close dev server after startup error.');
          logger.error(closeError);
        }
        throw error;
      }
    },
    afterListen: async () => {
      await context.hooks.onAfterStartDevServer.callBatch({
        port,
        routes,
        environments: context.environments,
      });
    },
    connectWebSocket: ({ server }: { server: HTTPServer }) => {
      if (
        state.devMiddlewares &&
        webSocketServers &&
        !webSocketServers.has(server)
      ) {
        server.on('upgrade', state.devMiddlewares.onUpgrade);
        webSocketServers.add(server);
      }
    },
    close: closeServer,
    printUrls,
    open: openPage,
  };

  try {
    urls = await getAddressUrls({ protocol, port, host });

    const setupPostCallbacks = await applyServerSetup(config.server.setup, {
      action: 'dev',
      server: devServer,
      environments: context.environments,
    });

    const hookPostCallbacks = (
      await context.hooks.onBeforeStartDevServer.callBatch({
        server: devServer,
        environments: context.environments,
      })
    ).filter((item) => typeof item === 'function');

    const postCallbacks = [...hookPostCallbacks, ...setupPostCallbacks];

    if (runCompile) {
      // print server url should between listen and beforeCompile
      context.hooks.onBeforeCreateCompiler.tapOnce(beforeCreateCompiler);
    } else {
      await beforeCreateCompiler();
    }

    state.buildManager = runCompile ? await startCompile() : undefined;

    state.fileWatcher = await setupWatchFiles({
      config,
      logger,
      buildManager: state.buildManager,
      root: context.rootPath,
    });

    state.devMiddlewares = await getDevMiddlewares({
      buildManager: state.buildManager,
      config,
      devServer,
      context,
      postCallbacks,
    });

    if (allowedHosts) {
      state.devMiddlewares.onUpgrade = withHostCheck(
        state.devMiddlewares.onUpgrade,
        allowedHosts,
      );
    }

    // start watching
    state.buildManager?.watch();

    unregisterRestart =
      context.restartManager.registerCleanup(closeServerResources);
    state.restartWatcher = watchFilesForRestart({
      watchFiles: config.dev.watchFiles,
      context,
      restartContext,
    });
  } catch (error) {
    try {
      await closeServer();
    } catch (closeError) {
      logger.error('Failed to close dev server after startup error.');
      logger.error(closeError);
    }
    throw error;
  }

  logger.debug('create dev server done');

  return devServer;
}
