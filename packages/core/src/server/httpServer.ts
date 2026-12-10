import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type {
  Http2SecureServer,
  Http2ServerRequest,
  Http2ServerResponse,
} from 'node:http2';
import type { Socket } from 'node:net';
import type { Connect, ServerConfig } from '../types';
import type { UpgradeEvent } from './helper';

export const createHttpServer = async ({
  serverConfig,
  middlewares,
}: {
  serverConfig: ServerConfig;
  middlewares: Connect.Server;
}): Promise<Http2SecureServer | Server> => {
  if (serverConfig.https) {
    const { createSecureServer } = await import('node:http2');
    return createSecureServer(
      {
        // Keep HTTP/1 clients working
        allowHTTP1: true,
        // increase the maximum memory (MiB)
        maxSessionMemory: 1024,
        ...serverConfig.https,
      },
      middlewares as unknown as (
        req: Http2ServerRequest,
        res: Http2ServerResponse,
      ) => void,
    );
  }

  const { createServer } = await import('node:http');
  return createServer(middlewares);
};

export type GatedHttpServer = {
  httpServer: Http2SecureServer | Server;
  markReady: () => void;
  closeGate: () => void;
};

type PendingRequest = {
  req: IncomingMessage;
  res: ServerResponse;
  onClose: () => void;
};

type UpgradeListener = (...args: unknown[]) => void;

type PendingUpgrade = {
  req: IncomingMessage;
  socket: Socket;
  head: Buffer;
  onClose: () => void;
  seenListeners?: Set<UpgradeListener>;
};

/**
 * Create an HTTP server that queues incoming requests and upgrade events until
 * `markReady` is called, allowing callers to bind the port before all
 * middlewares and upgrade handlers are registered.
 */
export const createGatedHttpServer = async ({
  serverConfig,
  middlewares,
}: {
  serverConfig: ServerConfig;
  middlewares: Connect.Server;
}): Promise<GatedHttpServer> => {
  let ready = false;
  let closed = false;
  const pendingRequests = new Set<PendingRequest>();
  const pendingUpgrades = new Set<PendingUpgrade>();

  const gatedMiddlewares = ((req: IncomingMessage, res: ServerResponse) => {
    if (ready) {
      middlewares(req, res);
      return;
    }

    if (closed) {
      res.destroy();
      return;
    }

    const onClose = () => {
      pendingRequests.delete(entry);
    };
    const entry: PendingRequest = {
      req,
      res,
      onClose,
    };
    res.once('close', onClose);
    pendingRequests.add(entry);
  }) as Connect.Server;

  const httpServer = await createHttpServer({
    serverConfig,
    middlewares: gatedMiddlewares,
  });

  const onUpgrade: UpgradeEvent = (req, socket, head) => {
    if (closed) {
      socket.destroy();
      return;
    }

    const onClose = () => {
      pendingUpgrades.delete(entry);
      socket.off('close', onClose);
      socket.off('error', onClose);
    };
    // Track listeners that already received this upgrade event so `markReady`
    // only replays it to listeners registered afterward.
    const seenListeners =
      httpServer.listenerCount('upgrade') > 1
        ? new Set(httpServer.rawListeners('upgrade') as UpgradeListener[])
        : undefined;
    const entry: PendingUpgrade = {
      req,
      socket,
      head: head.length > 0 ? Buffer.from(head) : head,
      onClose,
      seenListeners,
    };
    socket.once('close', onClose);
    socket.once('error', onClose);
    pendingUpgrades.add(entry);
  };
  httpServer.on('upgrade', onUpgrade);

  const markReady = () => {
    if (ready || closed) {
      return;
    }
    ready = true;
    httpServer.off('upgrade', onUpgrade);

    const requestEntries = [...pendingRequests];
    pendingRequests.clear();
    for (const entry of requestEntries) {
      entry.res.off('close', entry.onClose);
      if (closed) {
        entry.res.destroy();
      } else if (
        !entry.req.destroyed &&
        !entry.res.writableEnded &&
        !entry.res.destroyed
      ) {
        middlewares(entry.req, entry.res);
      }
    }

    const upgradeEntries = [...pendingUpgrades];
    pendingUpgrades.clear();
    for (const entry of upgradeEntries) {
      entry.socket.off('close', entry.onClose);
      entry.socket.off('error', entry.onClose);
      if (closed) {
        entry.socket.destroy();
        continue;
      }
      if (entry.socket.destroyed) {
        continue;
      }

      const listeners = httpServer.rawListeners('upgrade') as UpgradeListener[];
      if (listeners.length === 0) {
        entry.socket.destroy();
        continue;
      }

      const unseenListeners = entry.seenListeners
        ? listeners.filter((listener) => !entry.seenListeners!.has(listener))
        : listeners;
      for (const listener of unseenListeners) {
        if (closed || entry.socket.destroyed) {
          break;
        }
        listener.call(httpServer, entry.req, entry.socket, entry.head);
      }
    }
  };

  const closeGate = () => {
    if (closed) {
      return;
    }
    closed = true;
    ready = false;
    httpServer.off('upgrade', onUpgrade);

    const requestEntries = [...pendingRequests];
    pendingRequests.clear();
    for (const entry of requestEntries) {
      entry.res.off('close', entry.onClose);
      entry.res.destroy();
    }

    const upgradeEntries = [...pendingUpgrades];
    pendingUpgrades.clear();
    for (const entry of upgradeEntries) {
      entry.socket.off('close', entry.onClose);
      entry.socket.off('error', entry.onClose);
      entry.socket.destroy();
    }
  };

  return {
    httpServer,
    markReady,
    closeGate,
  };
};
