/**
 * The assets middleware is modified based on
 * https://github.com/webpack/webpack-dev-middleware
 *
 * MIT Licensed
 * Copyright JS Foundation and other contributors
 * https://github.com/webpack/webpack-dev-middleware/blob/master/LICENSE
 */

import { isAbsolute, join } from 'node:path';
import {
  type Compiler,
  type MultiCompiler,
  rspack,
  type Watching,
} from '@rspack/core';
import { CLIENT_PATH } from '../../constants';
import { createVirtualModule, isWebTarget, pick } from '../../helpers';
import { applyToCompiler, isMultiCompiler } from '../../helpers/compiler';
import { getEarlyStats } from '../../helpers/stats';
import { isOverlayEnabled } from '../../helpers/overlayConfig';
import { toPosixPath } from '../../helpers/path';
import type {
  InternalContext,
  LiveReload,
  NormalizedConfig,
  NormalizedEnvironmentConfig,
  RequestHandler,
  Rspack,
} from '../../types';
import { resolveHostname } from './../hmrFallback';
import { isServingAssets } from '../helper';
import type { SocketServer } from '../socketServer';
import { createAssetsMiddleware } from './middleware';
import { setupOutputFileSystem } from './setupOutputFileSystem';
import { setupWriteToDisk } from './setupWriteToDisk';

const noop = () => {};

export type MultiWatching = ReturnType<MultiCompiler['watch']>;

export type AssetsMiddlewareClose = (
  callback: (err?: Error | null) => void,
) => void;

export type AssetsMiddleware = RequestHandler & {
  watch: () => void;
  close: AssetsMiddlewareClose;
};

type NormalizedLiveReload = {
  enabled: boolean;
  html: boolean;
};

const normalizeLiveReload = (liveReload: LiveReload): NormalizedLiveReload => {
  if (typeof liveReload === 'boolean') {
    return { enabled: liveReload, html: liveReload };
  }
  return {
    enabled: true,
    html: liveReload.html !== false,
  };
};

const isWebPageCompiler = (compiler: Compiler): boolean => {
  const { platform } = compiler;

  // `output.target` only reflects Rsbuild's target. `tools.rspack` can override
  // the final Rspack target, and Browserslist targets can resolve to either a
  // browser or Node.js environment. The HMR client runs in a page context and
  // its overlay requires `document`, so use Rspack's normalized capabilities.
  // Do not exclude Node.js or Electron flags directly because hybrid targets,
  // such as `electron-renderer`, support both web and Node.js APIs.
  return Boolean(
    platform.web &&
    !platform.webworker &&
    compiler.options.output.environment?.document,
  );
};

const getCompilerInfo = (
  compiler: Compiler | MultiCompiler,
  environmentList: InternalContext['environmentList'],
) => {
  const allCompilers = isMultiCompiler(compiler)
    ? compiler.compilers
    : [compiler];
  // Classify compilers by Rsbuild's target, even when tools.rspack overrides it.
  const webCompilers = allCompilers.filter((_, index) =>
    isWebTarget(environmentList[index].config.output.target),
  );

  // Mixed web and Node.js builds can notify web clients before Node.js finishes.
  const earlyWebUpdates =
    webCompilers.length > 0 && webCompilers.length < allCompilers.length;

  return { allCompilers, webCompilers, earlyWebUpdates };
};

const isTsError = (error: Rspack.RspackError) =>
  'message' in error && error.stack?.includes('ts-checker-rspack-plugin');

export const setupServerHooks = ({
  context,
  compiler,
  token,
  socketServer,
  liveReload,
  earlyWebUpdates,
}: {
  context: InternalContext;
  compiler: Compiler;
  token: string;
  socketServer: SocketServer;
  liveReload: LiveReload;
  earlyWebUpdates: boolean;
}): void => {
  // Track error and warning counts to skip repeated `done` notifications
  // within the same build when these counts have not changed.
  let errorsCount: number | null = null;
  let warningsCount: number | null = null;

  const reset = () => {
    errorsCount = null;
    warningsCount = null;
    socketServer.clearEnvironmentStats(token);
  };

  // The previous build's `done` can run after `invalid` and restore its state.
  // Reset when the queued build starts, but keep state across repeated `done` calls.
  compiler.hooks.watchRun.tap('rsbuild-dev-server', reset);

  compiler.hooks.invalid.tap('rsbuild-dev-server', (fileName) => {
    reset();

    // reload page when HTML template changed
    if (
      typeof fileName === 'string' &&
      fileName.endsWith('.html') &&
      normalizeLiveReload(liveReload).html
    ) {
      socketServer.sendMessage({ type: 'full-reload' }, token);
    }
  });

  compiler.hooks.done.tap('rsbuild-dev-server', (stats) => {
    const { errors, warnings } = stats.compilation;
    if (errors.length === errorsCount && warnings.length === warningsCount) {
      return;
    }

    // In mixed web and Node.js builds, notify this environment's clients as
    // soon as it compiles successfully, without waiting for Node.js environments.
    if (
      errorsCount === null &&
      warningsCount === null &&
      earlyWebUpdates &&
      !stats.hasErrors()
    ) {
      socketServer.onEnvironmentDone(token, () => getEarlyStats(stats));
    }

    const isRecalled = errorsCount !== null || warningsCount !== null;
    errorsCount = errors.length;
    warningsCount = warnings.length;

    /**
     * The ts-checker-rspack-plugin asynchronously pushes Type errors and warnings
     * to `compilation.errors` and `compilation.warnings` and calls the `done` hook
     * again, so we need to detect changes in errors/warnings and render them in the
     * overlay or browser console.
     */
    if (isRecalled) {
      const tsErrors = errors.filter(isTsError);
      const tsWarnings = warnings.filter(isTsError);

      if (!tsErrors.length && !tsWarnings.length) {
        return;
      }

      const { stats: statsJson } = context.buildState;

      const handleTsIssues = (
        issues: Rspack.RspackError[],
        type: 'errors' | 'warnings',
        sendFn: (issues: Rspack.StatsError[], token: string) => void,
      ) => {
        const statsIssues = issues.map((item) =>
          pick(item, ['message', 'file']),
        );

        if (statsJson) {
          statsJson[type] = statsJson[type]
            ? [...statsJson[type], ...statsIssues]
            : statsIssues;
        }

        sendFn(statsIssues, token);
      };

      if (tsErrors.length > 0) {
        handleTsIssues(tsErrors, 'errors', (issues, token) => {
          socketServer.sendError(issues, token);
        });
        return;
      }

      if (tsWarnings.length > 0) {
        handleTsIssues(tsWarnings, 'warnings', (issues, token) => {
          socketServer.sendWarning(issues, token);
        });
        return;
      }
    }
  });
};

function applyHMREntry({
  config,
  compiler,
  token,
  resolvedHost,
  resolvedPort,
}: {
  config: NormalizedEnvironmentConfig;
  compiler: Compiler;
  token: string;
  resolvedHost: string;
  resolvedPort: number;
}) {
  if (
    !isWebPageCompiler(compiler) ||
    (!config.dev.hmr && !config.dev.liveReload)
  ) {
    return;
  }

  const { enabled: liveReloadEnabled } = normalizeLiveReload(
    config.dev.liveReload,
  );

  const { webSocketUrlResolver, ...clientConfig } = { ...config.dev.client };
  if (clientConfig.port === '<port>') {
    clientConfig.port = resolvedPort;
  }

  const resolverPath =
    webSocketUrlResolver && !isAbsolute(webSocketUrlResolver)
      ? join(compiler.context, webSocketUrlResolver)
      : webSocketUrlResolver;

  const hmrEntry = `import { init } from '${toPosixPath(join(CLIENT_PATH, 'hmr.js'))}';
${isOverlayEnabled(config.dev.client.overlay) ? `import '${toPosixPath(join(CLIENT_PATH, 'overlay.js'))}';` : ''}
${resolverPath ? `import urlResolver from ${JSON.stringify(toPosixPath(resolverPath))};` : ''}
init(
  '${token}',
  ${JSON.stringify(clientConfig)},
  ${JSON.stringify(resolvedHost)},
  ${resolvedPort},
  ${JSON.stringify(config.server.base)},
  ${liveReloadEnabled},
  ${Boolean(config.dev.browserLogs)},
  ${JSON.stringify(config.dev.client.logLevel)}${resolverPath ? ',\n  urlResolver' : ''}
)
`;

  new rspack.EntryPlugin(compiler.context, createVirtualModule(hmrEntry), {
    name: undefined,
  }).apply(compiler);
}

/**
 * The assets middleware handles compiler setup for development:
 * - Call `compiler.watch`
 * - Inject the HMR client path into page
 * - Notify server when compiler hooks are triggered
 */
export const assetsMiddleware = async ({
  config,
  compiler,
  context,
  socketServer,
  resolvedPort,
}: {
  config: NormalizedConfig;
  compiler: Compiler | MultiCompiler;
  context: InternalContext;
  socketServer: SocketServer;
  resolvedPort: number;
}): Promise<AssetsMiddleware> => {
  const { logger } = context;
  const resolvedHost = await resolveHostname(config.server.host);
  const { environmentList } = context;
  const { allCompilers, webCompilers, earlyWebUpdates } = getCompilerInfo(
    compiler,
    environmentList,
  );
  // Explicitly served non-web output must also finish before resolving assets.
  const canServeWebAssetsEarly =
    earlyWebUpdates &&
    !environmentList.some(
      (environment) =>
        isServingAssets(environment.config) &&
        !isWebTarget(environment.config.output.target),
    );

  const setupCompiler = (compiler: Compiler, index: number) => {
    const environment = environmentList[index];
    if (!environment) {
      return;
    }

    const token = environment.webSocketToken;
    if (!token) {
      return;
    }

    applyHMREntry({
      token,
      config: environment.config,
      compiler,
      resolvedHost,
      resolvedPort,
    });

    if (!isWebTarget(environment.config.output.target)) {
      return;
    }

    // register hooks for each compilation, update socket stats if recompiled
    setupServerHooks({
      context,
      compiler,
      socketServer,
      token,
      liveReload: environment.config.dev.liveReload,
      earlyWebUpdates,
    });
  };

  applyToCompiler(compiler, setupCompiler);

  // Keep separate queues so early web completion only releases asset requests.
  const assetCallbacks: (() => void)[] = [];
  const buildCallbacks: (() => void)[] = [];

  const flushCallbacks = (callbacks: (() => void)[]) => {
    // Drain before invoking callbacks so newly queued work stays pending.
    for (const callback of callbacks.splice(0)) {
      callback();
    }
  };

  const flushAllCallbacks = () => {
    flushCallbacks(assetCallbacks);
    flushCallbacks(buildCallbacks);
  };

  compiler.hooks.done.tap('rsbuild-dev-middleware', () => {
    process.nextTick(() => {
      if (context.buildState.status !== 'done') {
        return;
      }

      flushAllCallbacks();
    });
  });

  // Serve web assets early unless Node.js output is also served over HTTP.
  // Programmatic reads through `loadBundle` wait for their own environment.
  const compiledWebCompilers = new Set<Compiler>();
  const isWebReady = () =>
    canServeWebAssetsEarly && compiledWebCompilers.size === webCompilers.length;

  if (canServeWebAssetsEarly) {
    for (const item of webCompilers) {
      const reset = () => {
        compiledWebCompilers.delete(item);
      };
      item.hooks.invalid.tap('rsbuild-dev-middleware', reset);
      item.hooks.watchRun.tap('rsbuild-dev-middleware', reset);
      item.hooks.done.tap('rsbuild-dev-middleware', (stats) => {
        if (stats.hasErrors()) {
          return;
        }
        compiledWebCompilers.add(item);
        if (isWebReady()) {
          process.nextTick(() => {
            if (isWebReady()) {
              flushCallbacks(assetCallbacks);
            }
          });
        }
      });
    }
  }

  const writeToDiskList = environmentList.map(
    (environment) => environment.config.dev.writeToDisk,
  );
  if (writeToDiskList.some(Boolean)) {
    setupWriteToDisk(allCompilers, writeToDiskList, logger);
  }

  const outputFileSystem = await setupOutputFileSystem(
    writeToDiskList.every((writeToDisk) => writeToDisk === true),
    allCompilers,
  );

  const isBuildReady = () =>
    context.buildState.status === 'done' ||
    context.buildState.status === 'failed';

  const waitForAssets = (callback: () => void) => {
    if (isBuildReady() || isWebReady()) {
      callback();
    } else {
      assetCallbacks.push(callback);
    }
  };

  const waitForBuild = (callback: () => void) => {
    if (isBuildReady()) {
      callback();
    } else {
      buildCallbacks.push(callback);
    }
  };

  const instance = createAssetsMiddleware(
    context,
    { waitForAssets, waitForBuild },
    outputFileSystem,
  ) as AssetsMiddleware;

  let watching: Watching | MultiWatching | undefined;

  // API
  instance.watch = () => {
    if (compiler.watching) {
      watching = compiler.watching;
    } else {
      const watchOptions =
        allCompilers.length > 1
          ? allCompilers.map(({ options }) => options.watchOptions || {})
          : allCompilers[0].options.watchOptions || {};

      watching = compiler.watch(watchOptions, (error) => {
        if (error) {
          context.buildState.status = 'failed';
          context.buildState.hasErrors = true;

          // Fatal compiler errors do not trigger the `done` hook. Release
          // pending requests so the server can keep serving previous output.
          process.nextTick(flushAllCallbacks);

          if (error.message?.includes('× Error:')) {
            error.message = error.message.replace('× Error:', '').trim();
          }
          logger.error(error);
        }
      });
    }
  };

  instance.close = ((callback = noop) => {
    if (watching) {
      watching.close(callback);
    } else {
      callback();
    }
  }) satisfies AssetsMiddlewareClose;

  return instance;
};
