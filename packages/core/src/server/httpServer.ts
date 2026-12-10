import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type {
  Http2SecureServer,
  Http2ServerRequest,
  Http2ServerResponse,
} from 'node:http2';
import type { Connect, ServerConfig } from '../types';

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

/**
 * Create an HTTP server that queues incoming requests until `markReady` is called,
 * allowing callers to bind the port before all middlewares are registered.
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

  const markReady = () => {
    if (ready || closed) {
      return;
    }
    ready = true;
    const entries = [...pendingRequests];
    pendingRequests.clear();
    for (const entry of entries) {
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
  };

  const closeGate = () => {
    if (closed) {
      return;
    }
    closed = true;
    ready = false;
    const entries = [...pendingRequests];
    pendingRequests.clear();
    for (const entry of entries) {
      entry.res.off('close', entry.onClose);
      entry.res.destroy();
    }
  };

  return {
    httpServer,
    markReady,
    closeGate,
  };
};
