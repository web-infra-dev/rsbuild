import { once } from 'node:events';
import type { IncomingMessage, Server } from 'node:http';
import type { Http2SecureServer } from 'node:http2';
import type { Server as NetServer, Socket } from 'node:net';
import os from 'node:os';
import { posix, relative, sep } from 'node:path';
import { isNativeError } from 'node:util/types';
import { ALL_INTERFACES_IPV4, LOCALHOST } from '../constants';
import { color, isFunction, isWebTarget } from '../helpers';
import { getCommonParentPath } from '../helpers/path';
import {
  addTrailingSlash,
  removeLeadingSlash,
  removeTailingSlash,
} from '../helpers/url';
import type { Logger } from '../logger';
import type {
  InternalContext,
  NormalizedConfig,
  NormalizedEnvironmentConfig,
  OutputStructure,
  PrintUrls,
  PrintUrlsOptions,
  Routes,
  RsbuildConfig,
  RsbuildEntry,
  RsbuildMiddlewares,
} from '../types';
import type { RsbuildDevServer } from './devServer';
import type { RsbuildPreviewServer } from './previewServer';

/**
 * It used to subscribe http upgrade event
 */
export type UpgradeEvent = (
  req: IncomingMessage,
  socket: Socket,
  head: Buffer,
) => void;

export type ServerStartResult<T> = {
  /**
   * The URLs that server is listening on.
   */
  urls: string[];
  /**
   * The actual port used by the server.
   */
  port: number;
  /**
   * The dev server or preview server instance.
   */
  server: T;
};

export type StartDevServerResult = ServerStartResult<RsbuildDevServer>;

export type StartPreviewServerResult = ServerStartResult<RsbuildPreviewServer>;

// remove repeat '/'
export const normalizeUrl = (url: string): string =>
  url.replace(/([^:]\/)\/+/g, '$1');

/**
 * Make sure there is slash before and after prefix
 */
const formatPrefix = (input: string | undefined) => {
  let prefix = input;

  if (prefix?.startsWith('./')) {
    prefix = prefix.replace('./', '');
  }

  if (!prefix) {
    return '/';
  }

  const hasLeadingSlash = prefix.startsWith('/');
  const hasTailSlash = prefix.endsWith('/');
  return `${hasLeadingSlash ? '' : '/'}${prefix}${hasTailSlash ? '' : '/'}`;
};

// /a + /b => /a/b
export const joinUrlPath = (basePath: string, pathname: string): string => {
  if (basePath === '') {
    return pathname;
  }

  if (pathname === '') {
    return basePath;
  }

  return addTrailingSlash(basePath) + removeLeadingSlash(pathname);
};

const DEFAULT_MAX_ROUTES = 10;

const normalizeMaxRoutes = (maxRoutes: number | undefined): number => {
  if (maxRoutes === undefined) {
    return DEFAULT_MAX_ROUTES;
  }

  if (maxRoutes === Number.POSITIVE_INFINITY) {
    return maxRoutes;
  }

  return Math.max(0, Math.floor(maxRoutes));
};

const getPrintUrlsOptions = (
  printUrls: PrintUrls | undefined,
): PrintUrlsOptions => {
  if (printUrls && typeof printUrls === 'object') {
    return printUrls;
  }

  return {};
};

const getMoreEntriesMessage = (
  moreEntries: number,
  cliShortcutsEnabled: boolean,
): string => {
  if (cliShortcutsEnabled) {
    return `  ${color.dim(`... ${moreEntries} more entries, press `)}${color.bold(
      'u + enter',
    )}${color.dim(' to show all')}\n`;
  }

  return `  ${color.dim(`... ${moreEntries} more entries, set `)}${color.bold(
    'server.printUrls.maxRoutes',
  )}${color.dim(' to show more')}\n`;
};

export const isUrlPathUnderBase = (pathname: string, base: string): boolean => {
  const basePath = removeTailingSlash(base);
  return (
    basePath === '' ||
    pathname === basePath ||
    pathname.startsWith(`${basePath}/`)
  );
};

export const removeBasePath = (url: string, base: string): string => {
  const basePath = removeTailingSlash(base);
  if (basePath === '' || !url.startsWith(basePath)) {
    return url;
  }

  const nextChar = url[basePath.length];

  if (nextChar === undefined) {
    return '/';
  }

  if (nextChar === '/') {
    return url.slice(basePath.length);
  }

  if (nextChar === '?' || nextChar === '#') {
    return `/${url.slice(basePath.length)}`;
  }

  return url;
};

export const isServingAssets = (config: NormalizedEnvironmentConfig): boolean =>
  config.server.serveAssets ?? isWebTarget(config.output.target);

export const getRoutes = (context: InternalContext): Routes => {
  const environmentWithHtml = context.environmentList.filter(
    (item) =>
      isServingAssets(item.config) && Object.keys(item.htmlPaths).length > 0,
  );
  if (environmentWithHtml.length === 0) {
    return [];
  }

  const commonDistPath = getCommonParentPath(
    environmentWithHtml.map((item) => item.distPath),
  );

  return environmentWithHtml.reduce<Routes>((prev, environmentContext) => {
    const { distPath, config } = environmentContext;
    const distPrefix = relative(commonDistPath, distPath).split(sep).join('/');

    const routes = formatRoutes(
      environmentContext.htmlPaths,
      context.normalizedConfig!.server.base,
      posix.join(distPrefix, config.output.distPath.html),
      config.html.outputStructure,
    );
    return prev.concat(routes);
  }, []);
};

/*
 * format route by entry and adjust the index route to be the first
 */
export const formatRoutes = (
  entry: RsbuildEntry,
  base: string,
  distPathPrefix: string | undefined,
  outputStructure: OutputStructure | undefined,
): Routes => {
  const prefix = joinUrlPath(base, formatPrefix(distPathPrefix));

  const entryNames = Object.keys(entry);
  // Adjust the index route to be the first without sorting the other routes.
  const index = entryNames.indexOf('index');
  if (index > 0) {
    entryNames.splice(index, 1);
    entryNames.unshift('index');
  }

  return entryNames.map((entryName) => {
    // fix case: /html/index/index.html
    const isIndex = entryName === 'index' && outputStructure !== 'nested';
    const displayName = isIndex ? '' : entryName;
    return {
      entryName,
      pathname: prefix + displayName,
    };
  });
};

type AddressUrl = {
  label: string;
  name?: string;
  url: string;
};

// Keep long interface names from making startup logs excessively wide.
const MAX_NAME_LEN = 20;
const formatName = (name?: string) =>
  name
    ? `(${name.length > MAX_NAME_LEN ? `${name.slice(0, MAX_NAME_LEN - 1)}…` : name})`
    : name;

function getURLMessages(
  urls: AddressUrl[],
  routes: Routes,
  {
    maxRoutes = DEFAULT_MAX_ROUTES,
    showAllRoutes,
    cliShortcutsEnabled,
  }: {
    maxRoutes?: number;
    showAllRoutes?: boolean;
    cliShortcutsEnabled: boolean;
  },
) {
  const routeLimit = showAllRoutes
    ? Number.POSITIVE_INFINITY
    : normalizeMaxRoutes(maxRoutes);
  const printableRoutes = routeLimit === 0 ? [] : routes.slice(0, routeLimit);
  const moreEntries =
    routeLimit > 0 ? routes.length - printableRoutes.length : 0;

  // Interface names are only useful for distinguishing multiple network URLs.
  let nameCount = 0;
  for (const { name } of urls) {
    if (name && ++nameCount > 1) {
      break;
    }
  }
  const showNames = nameCount > 1;

  if (routes.length <= 1 || printableRoutes.length === 0) {
    const pathname = printableRoutes[0]?.pathname ?? '';
    const items = urls.map(({ label, name, url }) => ({
      label,
      name: showNames ? formatName(name) : undefined,
      url: normalizeUrl(`${url}${pathname}`),
    }));
    const labelWidth = Math.max(
      10,
      ...items.map((item) => item.label.trimEnd().length + 2),
    );
    const urlWidth = Math.max(
      0,
      ...items.map((item) => (item.name ? item.url.length : 0)),
    );
    let message = items
      .map(({ label, name, url }) => {
        const prefix = `➜  ${color.dim(label.trimEnd().padEnd(labelWidth))}`;
        const suffix = name
          ? `${' '.repeat(urlWidth - url.length + 2)}${color.dim(name)}`
          : '';
        return `  ${prefix}${color.cyan(url)}${suffix}\n`;
      })
      .join('');

    if (moreEntries > 0) {
      message += getMoreEntriesMessage(moreEntries, cliShortcutsEnabled);
    }

    return message;
  }

  let message = '';
  let prevLabel = '';
  let prevName: string | undefined;
  const entryWidth = Math.max(
    ...printableRoutes.map((route) => route.entryName.length),
  );
  urls.forEach(({ label, name, url }, index) => {
    const shortName = showNames ? formatName(name) : undefined;
    if (prevLabel !== label || prevName !== shortName) {
      if (index > 0) {
        message += '\n';
      }
      // Move the trailing colon after the interface name: `Network (Wi-Fi):`.
      const title = shortName
        ? `${label.trimEnd().slice(0, -1)} ${color.dim(shortName)}:`
        : label;
      message += `  ➜  ${title}\n`;
      prevLabel = label;
      prevName = shortName;
    }

    for (const { entryName, pathname } of printableRoutes) {
      message += `  ${color.dim('-')}  ${color.dim(
        entryName.padEnd(entryWidth + 4),
      )}${color.cyan(normalizeUrl(`${url}${pathname}`))}\n`;
    }
  });

  if (moreEntries > 0) {
    message += getMoreEntriesMessage(moreEntries, cliShortcutsEnabled);
  }

  return message;
}

export function printServerURLs({
  urls: originalUrls,
  port,
  routes,
  protocol,
  printUrls,
  fallbackPathname,
  showAllRoutes,
  cliShortcutsEnabled,
  originalConfig,
  logger,
}: {
  urls: AddressUrl[];
  port: number;
  routes: Routes;
  protocol: string;
  printUrls?: PrintUrls;
  fallbackPathname?: string;
  showAllRoutes?: boolean;
  cliShortcutsEnabled: boolean;
  originalConfig?: Readonly<RsbuildConfig>;
  logger: Logger;
}): string | null {
  if (printUrls === false) {
    return null;
  }

  let urls = originalUrls;
  const useCustomUrl = isFunction(printUrls);

  if (useCustomUrl) {
    const newUrls = printUrls({
      urls: urls.map((item) => item.url),
      port,
      routes,
      protocol,
    });

    if (!newUrls) {
      return null;
    }

    if (!Array.isArray(newUrls)) {
      throw new Error(
        `${color.dim('[rsbuild:config]')} "server.printUrls" must return an array, but got ${typeof newUrls}.`,
      );
    }

    urls = newUrls.map((u) => {
      const { url, label } = typeof u === 'string' ? { url: u } : u;
      return { url, label: label ?? getUrlLabel(url) };
    });
  }

  // If no urls, skip printing
  if (urls.length === 0) {
    return null;
  }

  // When there are no HTML routes, print the server base URL as the default
  // access path.
  const printableRoutes =
    routes.length === 0 && !useCustomUrl && fallbackPathname !== undefined
      ? [{ entryName: 'index', pathname: formatPrefix(fallbackPathname) }]
      : routes;

  // If no routes and not use custom url, skip printing
  if (printableRoutes.length === 0 && !useCustomUrl) {
    return null;
  }

  const printUrlsOptions = getPrintUrlsOptions(printUrls);
  let message = getURLMessages(urls, printableRoutes, {
    maxRoutes: useCustomUrl
      ? Number.POSITIVE_INFINITY
      : printUrlsOptions.maxRoutes,
    showAllRoutes,
    cliShortcutsEnabled,
  });

  if (originalConfig && originalConfig.server?.host === undefined) {
    message += `  ➜  ${color.dim('Network:')}  ${color.dim('use')} ${color.bold('--host')} ${color.dim('to expose')}\n`;
  }

  if (cliShortcutsEnabled === true && message.endsWith('\n')) {
    message = message.slice(0, -1);
  }

  logger.log(message);

  return message;
}

const LOOPBACK_PROBE_HOSTS = ['127.0.0.1', '::1'];

/**
 * `localhost` can resolve to either the IPv4 or the IPv6 loopback address, so
 * check both before listening. Otherwise a server that already holds the port
 * on the other loopback address is not detected.
 */
const checkLocalhostPortConflict = async (port: number): Promise<void> => {
  const { createServer } = await import('node:net');

  for (const host of LOOPBACK_PROBE_HOSTS) {
    const probe = createServer();
    probe.unref();

    try {
      probe.listen({ host, port });
      await once(probe, 'listening');
    } catch (e) {
      if (isNativeError(e) && 'code' in e && e.code === 'EADDRINUSE') {
        throw Object.assign(new Error('address already in use'), {
          code: 'EADDRINUSE',
        });
      }
      // Ignore address families that are not available on this machine.
    } finally {
      if (probe.listening) {
        await new Promise<void>((resolve, reject) => {
          probe.close((err) => (err ? reject(err) : resolve()));
        });
      }
    }
  }
};

/**
 * Bind a server instance to an available port, incrementing the port on `EADDRINUSE`
 * unless `strictPort` is enabled.
 */
export const listenServer = async (
  server: NetServer,
  {
    host,
    port,
    strictPort,
    lastPort,
    tryLimits = 20,
  }: {
    host: string;
    port: string | number;
    strictPort: boolean;
    lastPort?: number;
    tryLimits?: number;
  },
): Promise<number> => {
  if (typeof port === 'string') {
    port = Number.parseInt(port, 10);
  }

  if (port === 0 && lastPort !== undefined) {
    try {
      if (host === LOCALHOST) {
        await checkLocalhostPortConflict(lastPort);
      }
      server.listen({ port: lastPort, host });
      await once(server, 'listening');
      return lastPort;
    } catch (e) {
      if (!isNativeError(e) || !('code' in e) || e.code !== 'EADDRINUSE') {
        throw e;
      }
    }
  }

  const original = port;
  let attempts = 0;
  let lastError: unknown;

  while (attempts <= tryLimits) {
    try {
      if (host === LOCALHOST && port !== 0) {
        await checkLocalhostPortConflict(port);
      }
      server.listen({ port, host });
      await once(server, 'listening');
      if (port === 0) {
        const address = server.address();
        if (address && typeof address !== 'string') {
          return address.port;
        }
      }
      return port;
    } catch (e) {
      if (!isNativeError(e) || !('code' in e) || e.code !== 'EADDRINUSE') {
        throw e;
      }
      if (strictPort && original !== 0) {
        throw new Error(
          `${color.dim('[rsbuild:server]')} Port ${color.yellow(
            original,
          )} is occupied, please choose another one.`,
          { cause: e },
        );
      }
      lastError = e;
      if (original !== 0) {
        port++;
      }
      attempts++;
    }
  }

  throw new Error(
    `${color.dim('[rsbuild:server]')} Failed to find an available port after ${
      tryLimits + 1
    } attempts, starting from ${color.yellow(original)}.`,
    { cause: lastError },
  );
};

/**
 * Get available free port.
 * @param port - Current port want to use.
 * @param tryLimits - Maximum number of retries.
 * @param strictPort - Whether to throw an error when the port is occupied.
 * @returns Available port number.
 */
export const getPort = async (options: {
  host: string;
  port: string | number;
  strictPort: boolean;
  lastPort?: number;
  tryLimits?: number;
}): Promise<number> => {
  const { createServer } = await import('node:net');
  const server = createServer();
  server.unref();

  try {
    return await listenServer(server, options);
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  }
};

export const getPortTip = (
  originalPort: number,
  port: number,
): string | undefined =>
  originalPort !== 0 && port !== originalPort
    ? `port ${originalPort} is in use, ${color.yellow(`using port ${port}.`)}`
    : undefined;

export const resolvePort = async (
  config: NormalizedConfig,
  lastPort?: number,
): Promise<{
  port: number;
  portTip: string | undefined;
}> => {
  const { host, port: originalPort, strictPort } = config.server;
  const port = await getPort({
    host,
    port: originalPort,
    strictPort,
    lastPort,
  });
  return {
    port,
    portTip: getPortTip(originalPort, port),
  };
};

const WILDCARD_HOSTS = new Set([
  ALL_INTERFACES_IPV4,
  '::',
  '0000:0000:0000:0000:0000:0000:0000:0000',
]);

const LOOPBACK_HOSTS = new Set([
  LOCALHOST,
  '127.0.0.1',
  '::1',
  '0000:0000:0000:0000:0000:0000:0000:0001',
]);

export const isWildcardHost = (host: string): boolean =>
  WILDCARD_HOSTS.has(host);

const isLoopbackHost = (host: string) => LOOPBACK_HOSTS.has(host);

export const getHostInUrl = async (host: string): Promise<string> => {
  if (host === ALL_INTERFACES_IPV4 || host === LOCALHOST) {
    return LOCALHOST;
  }

  const { isIPv6 } = await import('node:net');
  if (isIPv6(host)) {
    return host === '::' ? '[::1]' : `[${host}]`;
  }
  return host;
};

const concatUrl = ({
  host,
  port,
  protocol,
}: {
  host: string;
  port: number;
  protocol: string;
}) => `${protocol}://${host}:${port}`;

const LOCAL_LABEL = 'Local:  ';
const NETWORK_LABEL = 'Network:  ';

const getUrlLabel = (url: string) => {
  try {
    const { hostname } = new URL(url);
    return isLoopbackHost(hostname) ? LOCAL_LABEL : NETWORK_LABEL;
  } catch {
    return NETWORK_LABEL;
  }
};

export const getAddressUrls = async ({
  protocol,
  port,
  host,
}: {
  protocol: string;
  port: number;
  host?: string;
}): Promise<AddressUrl[]> => {
  if (host && !isWildcardHost(host)) {
    const url = concatUrl({
      port,
      host: await getHostInUrl(host),
      protocol,
    });
    return [
      {
        label: isLoopbackHost(host) ? LOCAL_LABEL : NETWORK_LABEL,
        url,
      },
    ];
  }

  const urls: AddressUrl[] = [];
  // The same address may be reported by multiple network interfaces.
  const seen = new Set<string>();
  let hasLocal = false;

  for (const [name, infos] of Object.entries(os.networkInterfaces())) {
    for (const info of infos ?? []) {
      // `family` is a string in Node <= 17 and a number in newer versions.
      const family = info.family as string | number;
      if ((family !== 'IPv4' && family !== 4) || seen.has(info.address)) {
        continue;
      }
      seen.add(info.address);

      if (isLoopbackHost(info.address) || info.internal) {
        // Avoid printing localhost more than once.
        // https://github.com/web-infra-dev/rsbuild/discussions/1543
        if (!hasLocal) {
          urls.push({
            label: LOCAL_LABEL,
            url: concatUrl({ host: LOCALHOST, port, protocol }),
          });
          hasLocal = true;
        }
      } else {
        urls.push({
          label: NETWORK_LABEL,
          name,
          url: concatUrl({ host: info.address, port, protocol }),
        });
      }
    }
  }

  return urls;
};

export function getServerTerminator(
  server: Server | Http2SecureServer,
): () => Promise<void> {
  let listened = server.listening;
  const pendingSockets = new Set<Socket>();

  const onConnection = (socket: Socket) => {
    pendingSockets.add(socket);
    socket.on('close', () => {
      pendingSockets.delete(socket);
    });
  };

  server.on('connection', onConnection);
  server.on('secureConnection', onConnection);
  if (!listened) {
    server.once('listening', () => {
      listened = true;
    });
  }

  return () =>
    new Promise<void>((resolve, reject) => {
      for (const socket of pendingSockets) {
        socket.destroy();
      }
      if (listened) {
        server.close((err?: NodeJS.ErrnoException) => {
          // Continue cleanup if the caller has already closed the HTTP server.
          if (err && err.code !== 'ERR_SERVER_NOT_RUNNING') {
            reject(err);
          } else {
            resolve();
          }
        });
      } else {
        resolve();
      }
    });
}

/**
 * Escape HTML characters
 * @example
 * escapeHtml('<div>Hello</div>') // '&lt;div&gt;Hello&lt;/div&gt;'
 */
export function escapeHtml(text: string | null | undefined): string {
  if (!text) {
    return '';
  }
  // `&` must be replaced first to avoid double-escaping
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const HttpCode = {
  Ok: 200,
  NotModified: 304,
  BadRequest: 400,
  Forbidden: 403,
  NotFound: 404,
  PreconditionFailed: 412,
  RangeNotSatisfiable: 416,
  InternalServerError: 500,
} as const;

/**
 * The public server API shared by both the dev and preview servers.
 */
export type RsbuildServerBase = {
  /**
   * Close the server.
   * Calls the `onCloseDevServer` or `onClosePreviewServer` hook and waits for
   * async cleanup callbacks to complete.
   */
  close: () => Promise<void>;
  /**
   * The Node.js HTTP server instance.
   * - Will be `Http2SecureServer` if `server.https` config is used.
   * - Will be `null` if `server.middlewareMode` is enabled.
   */
  httpServer:
    import('node:http').Server | import('node:http2').Http2SecureServer | null;
  /**
   * The `connect` app instance.
   * Can be used to attach custom middlewares to the server.
   */
  middlewares: RsbuildMiddlewares;
  /**
   * Open URL in the browser after starting the server.
   */
  open: () => Promise<void>;
  /**
   * The resolved port.
   * By default, Rsbuild server listens on port `3000` and automatically increments
   * the port number if the port is occupied.
   */
  port: number;
  /**
   * Print the server URLs.
   */
  printUrls: () => void;
};

export const getPublicDirPaths = (
  config: NormalizedConfig,
  watchOnly = false,
): string[] => {
  const paths = new Set<string>();

  for (const { server } of Object.values(config.environments)) {
    for (const { name, watch } of server.publicDir) {
      if (!watchOnly || watch) {
        paths.add(name);
      }
    }
  }

  return [...paths];
};
