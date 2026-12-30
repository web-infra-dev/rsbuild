import type {
  ClientMessage,
  ClientMessageError,
  ServerMessage,
  ServerMessageErrors,
  ServerMessageFullReload,
  ServerMessageResolvedClientError,
} from '../server/socketServer';
import type {
  LogLevel,
  NormalizedClientConfig,
  WebSocketUrlResolver,
} from '../types';
import { resolveLocation } from './location';
import { logger } from './log';

let createOverlay: undefined | ((title: string, content: string) => void);
let clearOverlay: undefined | (() => void);

const WS_CONNECT = 'rsbuild:ws:connect';
const WS_DISCONNECT = 'rsbuild:ws:disconnect';

type CustomListenersMap = Map<string, ((data?: unknown) => void)[]>;

declare const RSPACK_INTERCEPT_MODULE_EXECUTION: ((options: {
  module: { hot: Rspack.Hot };
}) => void)[];

const getErrorField = (
  error: unknown,
  field: 'message' | 'name' | 'stack',
): string | undefined => {
  if (error instanceof Error) {
    return error[field];
  }
};

const formatErrorLikeMessage = (error: unknown): string | undefined => {
  if (!(error instanceof Error)) {
    return;
  }

  const message = getErrorField(error, 'message');
  if (message === undefined) {
    return;
  }

  const name = getErrorField(error, 'name');
  return name ? `${name}: ${message}` : message;
};

// Install a patched `module.hot.on` that records per-module listeners and
// removes them from the global map when the module is disposed,
// and a `module.hot.send` that sends custom events to the server.
function setupCustomHMR(
  customListenersMap: CustomListenersMap,
  send: (event: string, data?: unknown) => void,
): void {
  RSPACK_INTERCEPT_MODULE_EXECUTION.push(({ module }) => {
    module.hot.send = send;

    const newListeners: CustomListenersMap = new Map();

    const addToMap = (
      map: CustomListenersMap,
      event: string,
      cb: (payload?: unknown) => void,
    ) => {
      const existing = map.get(event) || [];
      existing.push(cb);
      map.set(event, existing);
    };

    module.hot.on = (event: string, cb: (payload: any) => void) => {
      addToMap(customListenersMap, event, cb);
      addToMap(newListeners, event, cb);
    };

    module.hot.dispose(() => {
      for (const [event, staleFns] of newListeners) {
        const listeners = customListenersMap.get(event);
        if (!listeners) continue;

        customListenersMap.set(
          event,
          listeners.filter((l) => !staleFns.includes(l)),
        );
      }
    });
  });
}

export const registerOverlay = (
  createFn: (title: string, content: string) => void,
  clearFn: () => void,
): void => {
  createOverlay = createFn;
  clearOverlay = clearFn;
};

export function init(
  token: string,
  config: NormalizedClientConfig,
  serverHost: string,
  serverPort: number,
  serverBase: string,
  liveReload: boolean,
  browserLogs: boolean,
  logLevel: LogLevel,
  resolveWebSocketUrl?: WebSocketUrlResolver,
): void {
  logger.level = logLevel;

  const queuedMessages: string[] = [];
  // Ids of the runtime errors sent to the server
  const clientErrors: { id: string; message?: string }[] = [];

  const customListenersMap: CustomListenersMap = new Map();

  // Hash of the last successful build
  let lastHash: string | undefined;
  let hasBuildErrors = false;
  const base = serverBase.endsWith('/') ? serverBase : `${serverBase}/`;

  function formatURL(fallback?: boolean) {
    const location = resolveLocation(self.location);
    const hostname = (fallback ? serverHost : config.host) || location.hostname;
    const port = (fallback ? serverPort : config.port) || location.port;
    const protocol =
      config.protocol || (location.protocol === 'https:' ? 'wss' : 'ws');
    const pathname = config.path;

    if (typeof URL !== 'undefined' && 'searchParams' in URL.prototype) {
      const url = new URL('http://localhost');
      url.port = String(port);
      url.hostname = hostname;
      url.protocol = protocol;
      url.pathname = pathname;
      url.searchParams.append('token', token);
      return url.toString();
    }

    // compatible with IE 11 and legacy WebKit where URL lacks searchParams
    const colon = protocol.indexOf(':') === -1 ? ':' : '';
    return `${protocol}${colon}//${hostname}:${port}${pathname}?token=${token}`;
  }

  function getSocketURL(fallback?: boolean) {
    const url = formatURL(fallback);
    return resolveWebSocketUrl ? resolveWebSocketUrl(url) : url;
  }

  function clearBuildErrors() {
    // Clean up outdated compile errors
    if (hasBuildErrors) {
      console.clear?.();
      hasBuildErrors = false;
      // Another environment can recover without changing this client's hash.
      clearOverlay?.();
      renderClientErrors();
    }
  }

  // Successful compilation.
  function handleSuccess() {
    clearBuildErrors();
    tryApplyUpdates();
  }

  // Compilation with warnings (e.g. ESLint).
  function handleWarnings({ text }: { text: string[] }) {
    clearBuildErrors();

    for (let i = 0; i < text.length; i++) {
      if (i === 5) {
        logger.warn(
          '[rsbuild] Additional warnings detected. View complete log in terminal for details.',
        );
        break;
      }
      logger.warn(text[i]);
    }

    tryApplyUpdates();
  }

  // Compilation with errors (e.g. syntax error or missing modules).
  function handleErrors({ text, html }: ServerMessageErrors['data']) {
    if (hasBuildErrors) {
      console.clear?.();
    }
    hasBuildErrors = true;

    // Also log them to the console.
    for (const error of text) {
      logger.error(error);
    }

    const { overlay } = config;
    if (
      createOverlay &&
      (overlay === true ||
        (typeof overlay === 'object' && overlay.errors !== false))
    ) {
      if (html) {
        createOverlay('Build failed', html);
      } else {
        clearOverlay?.();
      }
    }
  }

  function handleResolvedClientError({
    id,
    message,
  }: ServerMessageResolvedClientError['data']): void {
    const clientError = clientErrors.find((item) => item.id === id);
    // Ignore responses for errors cleared by a newer compilation.
    if (!clientError) {
      return;
    }
    // Keep errors from early updates until full-build diagnostics allow displaying them.
    clientError.message = message;
    renderClientErrors();
  }

  function renderClientErrors() {
    if (!createOverlay || hasBuildErrors) {
      return;
    }

    const message = clientErrors
      .map((item) => item.message)
      .filter(Boolean)
      .join('\n\n');
    if (message) {
      createOverlay('Runtime errors', message);
    }
  }

  // BUILD_HASH is replaced with import.meta.rspackHash when the client is prebuilt,
  // then resolved to the current compilation hash.
  const shouldUpdate = () => lastHash !== BUILD_HASH;

  const handleApplyUpdates = (
    err: unknown,
    updatedModules: (string | number)[] | null,
  ) => {
    const forcedReload = err || !updatedModules;
    if (forcedReload) {
      if (err) {
        logger.error(
          '[rsbuild] HMR update failed, performing full reload:',
          err,
        );
      }
      fullReload();
      return;
    }

    // While we were updating, there was a new update! Do it again.
    tryApplyUpdates();
  };

  // Attempt to update code on the fly, fall back to a hard reload.
  function tryApplyUpdates() {
    // detect is there a newer version of this code available
    if (!shouldUpdate()) {
      return;
    }

    if (import.meta.webpackHot) {
      // Rspack disallows updates in other states.
      if (import.meta.webpackHot.status() !== 'idle') {
        return;
      }

      // https://rspack.rs/api/runtime-api/module-variables#importmetawebpackhot
      import.meta.webpackHot.check(true).then(
        (updatedModules) => {
          handleApplyUpdates(null, updatedModules);
        },
        (err: unknown) => {
          handleApplyUpdates(err, null);
        },
      );
      return;
    }

    // HotModuleReplacementPlugin is not registered in Rspack configuration
    // fallback to reload page
    fullReload();
  }

  let socket: WebSocket | null = null;
  let connected = false;
  let reconnectCount = 0;
  let pingIntervalId: ReturnType<typeof setInterval>;

  const isSocketReady = () => socket && socket.readyState === socket.OPEN;
  const socketSend = (message: string) => {
    if (isSocketReady()) {
      socket!.send(message);
    }
  };
  // Queue messages sent before the socket is ready
  const sendOrQueue = (data: ClientMessage) => {
    const message = JSON.stringify(data);
    if (isSocketReady()) {
      socketSend(message);
    } else {
      queuedMessages.push(message);
    }
  };

  function setConnected(value: boolean) {
    // Failed handshakes and retries don't close an established connection.
    if (connected === value) {
      return;
    }
    connected = value;
    const event = connected ? WS_CONNECT : WS_DISCONNECT;
    customListenersMap.get(event)?.forEach((cb) => {
      try {
        cb();
      } catch (error) {
        // A listener must not prevent reconnection or other listeners from running.
        logger.error(`[rsbuild] Error in ${event} listener:`, error);
      }
    });
  }

  function onOpen() {
    // Notify users that the WebSocket has successfully connected.
    logger.info('[rsbuild] WebSocket connected.');

    // Reset reconnect count
    reconnectCount = 0;

    // To prevent WebSocket timeouts caused by proxies (e.g., nginx, docker),
    // send a periodic ping message to keep the connection alive.
    pingIntervalId = setInterval(() => {
      socketSend(JSON.stringify({ type: 'ping' }));
    }, 30000);

    if (queuedMessages.length) {
      queuedMessages.forEach(socketSend);
      queuedMessages.length = 0;
    }
    setConnected(true);
  }

  function onMessage(e: MessageEvent<string>) {
    const message = JSON.parse(e.data) as ServerMessage;

    switch (message.type) {
      case 'hash':
      case 'early-update':
        // Update the last compilation hash
        lastHash = message.data;

        if (shouldUpdate()) {
          clientErrors.length = 0;
          if (!hasBuildErrors) {
            clearOverlay?.();
          }
        }
        if (message.type === 'early-update') {
          // Apply web updates without clearing errors from the last full build.
          tryApplyUpdates();
        }
        break;
      case 'ok':
        handleSuccess();
        break;
      // Triggered when the client must perform a full page reload.
      case 'full-reload':
        fullReload(message.data);
        break;
      case 'static-changed':
        fullReload();
        break;
      case 'warnings':
        handleWarnings(message.data);
        break;
      case 'errors':
        handleErrors(message.data);
        break;
      case 'resolved-client-error':
        handleResolvedClientError(message.data);
        break;
      case 'custom': {
        const { event, data } = message.data;
        if (event && event !== WS_CONNECT && event !== WS_DISCONNECT) {
          const cbs = customListenersMap.get(event);
          if (cbs) {
            cbs.forEach((cb) => {
              cb(data);
            });
          }
        }
        break;
      }
      // no default
    }
  }

  function onClose() {
    cleanupSocket();

    if (reconnectCount >= config.reconnect) {
      if (config.reconnect > 0) {
        logger.warn(
          '[rsbuild] WebSocket connection failed after maximum retry attempts.',
        );
      }
      return;
    }

    if (reconnectCount === 0) {
      logger.info('[rsbuild] WebSocket connection lost. Reconnecting...');
    }
    reconnectCount++;
    const delay = reconnectCount <= 5 ? 1000 : 5000;

    if (typeof document === 'undefined') {
      setTimeout(connect, delay);
      return;
    }

    // Only listen while a retry is pending. A hidden page waits for visibility.
    const timer = setTimeout(reconnect, delay);
    document.addEventListener('visibilitychange', reconnect);
    window.addEventListener('online', reconnect);

    function reconnect() {
      if (document.hidden) {
        return;
      }

      document.removeEventListener('visibilitychange', reconnect);
      window.removeEventListener('online', reconnect);
      clearTimeout(timer);
      connect();
    }
  }

  function onSocketError() {
    if (resolveWebSocketUrl) {
      return;
    }

    if (getSocketURL() !== getSocketURL(true)) {
      logger.error(
        '[rsbuild] WebSocket connection failed. Trying direct connection fallback.',
      );
      cleanupSocket();
      connect(true);
    }
  }

  function sendError(message: string, error?: unknown) {
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const messageInfo: ClientMessageError = {
      type: 'client-error',
      id,
      message,
      name: getErrorField(error, 'name'),
      stack: getErrorField(error, 'stack'),
    };

    clientErrors.push({ id });
    sendOrQueue(messageInfo);
  }

  function onUnhandledRejection({ reason }: PromiseRejectionEvent) {
    let message: string;

    const errorMessage = formatErrorLikeMessage(reason);
    if (errorMessage !== undefined) {
      message = errorMessage;
    } else if (typeof reason === 'string') {
      message = reason;
    } else {
      try {
        message = JSON.stringify(reason);
      } catch {
        return;
      }
    }

    sendError(`Uncaught (in promise) ${message}`, reason);
  }

  // Establishing a WebSocket connection with the server.
  function connect(fallback = false) {
    if (reconnectCount === 0) {
      logger.info('[rsbuild] WebSocket connecting...');
    }

    const socketUrl = getSocketURL(fallback);
    socket = new WebSocket(socketUrl);
    socket.addEventListener('open', onOpen);
    // Attempt to reconnect after disconnection
    socket.addEventListener('close', onClose);
    // Handle messages from the server.
    socket.addEventListener('message', onMessage);
    // Handle errors
    if (!fallback) {
      socket.addEventListener('error', onSocketError);
    }
  }

  function cleanupSocket() {
    clearInterval(pingIntervalId);
    if (socket) {
      socket.removeEventListener('open', onOpen);
      socket.removeEventListener('close', onClose);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('error', onSocketError);
      socket = null;
    }
    setConnected(false);
  }

  function fullReload(data?: ServerMessageFullReload['data']) {
    if (!liveReload || typeof document === 'undefined') {
      return;
    }

    const path = data?.path;
    if (path?.endsWith('.html')) {
      const pathname = decodeURI(location.pathname);
      const targetPath = base + path.slice(1);
      const targetPathWithoutExt = targetPath.slice(0, -'.html'.length);
      if (
        pathname === targetPath ||
        pathname === targetPathWithoutExt ||
        (pathname.endsWith('/') && `${pathname}index.html` === targetPath)
      ) {
        location.reload();
      }
      return;
    }

    location.reload();
  }

  if (browserLogs && typeof window !== 'undefined') {
    window.addEventListener('error', ({ message, error }) => {
      sendError(message, error);
    });
    window.addEventListener('unhandledrejection', onUnhandledRejection);
  }

  if (import.meta.webpackHot) {
    setupCustomHMR(customListenersMap, (event, data) => {
      sendOrQueue({ type: 'custom', event, data });
    });
  }

  connect();
}
