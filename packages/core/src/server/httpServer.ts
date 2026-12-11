import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type {
  Http2SecureServer,
  Http2ServerRequest,
  Http2ServerResponse,
} from 'node:http2';
import type { Socket } from 'node:net';
import type { Connect, NormalizedServerConfig, ServerConfig } from '../types';
import { getPortTip, getServerTerminator, listenServer } from './helper';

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

type PendingUpgrade = {
  req: IncomingMessage;
  socket: Socket;
  head: Buffer;
  onClose: () => void;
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

  // Keep Node.js from destroying early upgrade sockets before real
  // `upgrade` listeners are attached.
  const keepUpgradeOpen = () => {};
  httpServer.on('upgrade', keepUpgradeOpen);

  const originalEmit = Reflect.get(httpServer, 'emit') as (
    this: Http2SecureServer | Server,
    event: string | symbol,
    ...args: unknown[]
  ) => boolean;
  const hasOwnEmit = Object.hasOwn(httpServer, 'emit');

  const gatedEmit = function (
    this: Http2SecureServer | Server,
    event: string | symbol,
    ...args: unknown[]
  ): boolean {
    if (event !== 'upgrade' || ready) {
      return originalEmit.call(this, event, ...args);
    }

    const [req, socket, head] = args as [IncomingMessage, Socket, Buffer];
    if (closed) {
      socket.destroy();
      return true;
    }

    const onClose = () => {
      pendingUpgrades.delete(entry);
      socket.off('close', onClose);
      socket.off('error', onClose);
    };
    const entry: PendingUpgrade = {
      req,
      socket,
      head: head.length > 0 ? Buffer.from(head) : head,
      onClose,
    };
    socket.once('close', onClose);
    socket.once('error', onClose);
    pendingUpgrades.add(entry);
    return true;
  } as typeof httpServer.emit;

  httpServer.emit = gatedEmit;

  const detachUpgradeGate = () => {
    httpServer.off('upgrade', keepUpgradeOpen);
    if (httpServer.emit === gatedEmit) {
      if (hasOwnEmit) {
        httpServer.emit = originalEmit as typeof httpServer.emit;
      } else {
        delete (httpServer as { emit?: typeof httpServer.emit }).emit;
      }
    }
  };

  const markReady = () => {
    if (ready || closed) {
      return;
    }
    ready = true;
    detachUpgradeGate();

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
      if (closed || httpServer.listenerCount('upgrade') === 0) {
        entry.socket.destroy();
      } else if (!entry.socket.destroyed) {
        httpServer.emit('upgrade', entry.req, entry.socket, entry.head);
      }
    }
  };

  const closeGate = () => {
    if (closed) {
      return;
    }
    closed = true;
    ready = false;
    detachUpgradeGate();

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

export type ListeningGatedHttpServer = GatedHttpServer & {
  port: number;
  portTip: string | undefined;
  serverTerminator: () => Promise<void>;
};

export const listenGatedHttpServer = async ({
  serverConfig,
  middlewares,
  lastPort,
}: {
  serverConfig: NormalizedServerConfig;
  middlewares: Connect.Server;
  lastPort?: number;
}): Promise<ListeningGatedHttpServer> => {
  const gatedServer = await createGatedHttpServer({
    serverConfig,
    middlewares,
  });
  const serverTerminator = getServerTerminator(gatedServer.httpServer);

  let port: number;
  try {
    port = await listenServer(gatedServer.httpServer, {
      host: serverConfig.host,
      port: serverConfig.port,
      strictPort: serverConfig.strictPort,
      lastPort,
    });
  } catch (error) {
    gatedServer.closeGate();
    throw error;
  }

  return {
    ...gatedServer,
    port,
    portTip: getPortTip(serverConfig.port, port),
    serverTerminator,
  };
};
