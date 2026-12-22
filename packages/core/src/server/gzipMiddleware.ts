import type {
  OutgoingHttpHeader,
  OutgoingHttpHeaders,
  ServerResponse,
} from 'node:http';
import zlib from 'node:zlib';
import type { CompressOptions, RequestHandler } from '../types';

const ENCODING_REGEX =
  /^((?:x-)?gzip|identity|\*)(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i;
const TEXT_LIKE_MIME_TYPE = /text|javascript|\/json|xml|\+(?:json|yaml)$/;
const COMPRESSIBLE_ASSET_TYPES = new Set([
  'application/toml',
  'application/wasm',
  'application/yaml',
  'font/collection',
  'font/otf',
  'font/ttf',
  'image/bmp',
]);

type WriteHeadHeaders = OutgoingHttpHeaders | OutgoingHttpHeader[];

const acceptsGzip = (accept: string) => {
  const weights = new Map<string, number>();
  for (const coding of accept.split(',')) {
    const match = ENCODING_REGEX.exec(coding.trim());
    if (match) {
      const name = match[1].toLowerCase();
      const encoding = name === 'x-gzip' ? 'gzip' : name;
      const weight = Number(match[2] ?? 1);
      weights.set(encoding, Math.max(weights.get(encoding) ?? 0, weight));
    }
  }

  const gzipWeight = weights.get('gzip');
  if (gzipWeight !== undefined) {
    return gzipWeight > 0;
  }

  // A wildcard allows gzip if identity was explicitly declined.
  return weights.get('identity') === 0 && (weights.get('*') ?? 0) > 0;
};

const getMimeType = (contentType: string) => {
  const index = contentType.indexOf(';');
  return (index === -1 ? contentType : contentType.slice(0, index))
    .trim()
    .toLowerCase();
};

const setWriteHeadHeaders = (
  res: ServerResponse,
  headers: WriteHeadHeaders,
) => {
  if (Array.isArray(headers)) {
    const seen = new Set<string>();

    for (let index = 0; index < headers.length; index += 2) {
      const key = String(headers[index]);
      const value = headers[index + 1];

      if (value !== undefined) {
        const lowerKey = key.toLowerCase();
        if (!seen.has(lowerKey)) {
          seen.add(lowerKey);
          res.removeHeader(key);
        }

        res.appendHeader(key, Array.isArray(value) ? value : String(value));
      }
    }
    return;
  }

  for (const key of Object.keys(headers)) {
    const value = headers[key];

    if (value !== undefined) {
      res.setHeader(key, value);
    }
  }
};

const shouldCompress = (res: ServerResponse) => {
  // already compressed
  if (res.getHeader('Content-Encoding')) {
    return false;
  }

  const contentType = res.getHeader('Content-Type');
  if (!contentType) {
    return false;
  }

  const mimeType = getMimeType(String(contentType));
  // Gzip buffering can delay server-sent events.
  if (mimeType === 'text/event-stream') {
    return false;
  }

  if (
    !TEXT_LIKE_MIME_TYPE.test(mimeType) &&
    !COMPRESSIBLE_ASSET_TYPES.has(mimeType)
  ) {
    return false;
  }

  const size = res.getHeader('Content-Length');
  return size === undefined || Number(size) > 1024;
};

export function gzipMiddleware({
  filter,
  level = zlib.constants.Z_BEST_SPEED,
}: CompressOptions = {}): RequestHandler {
  return function gzipMiddleware(req, res, next): void {
    if (filter && !filter(req, res)) {
      next();
      return;
    }

    const accept = req.headers['accept-encoding'];
    const encoding = typeof accept === 'string' && acceptsGzip(accept);

    if (req.method === 'HEAD' || !encoding) {
      next();
      return;
    }

    let gzip: zlib.Gzip | undefined;
    let started = false;
    let writeHeadStatus: number | undefined;
    let writeHeadMessage: string | undefined;

    const on = res.on.bind(res);
    const end = res.end.bind(res);
    const write = res.write.bind(res);
    const writeHead = res.writeHead.bind(res);

    const listeners: [string | symbol, (...args: any[]) => void][] = [];

    // Node.js responses do not have flush(). Add it so frameworks can flush the gzip buffer.
    res.flush = () => {
      // Do not call start(): headers must remain editable if no body has been written yet.
      // Flush without ending the stream or resetting compression history.
      gzip?.flush(zlib.constants.Z_SYNC_FLUSH);
    };

    const start = () => {
      if (started) {
        return;
      }
      started = true;

      const compress = shouldCompress(res);
      if (compress) {
        const contentLength = Number(res.getHeader('Content-Length'));
        res.setHeader('Content-Encoding', 'gzip');
        res.removeHeader('Content-Length');

        gzip = zlib.createGzip({
          level,
          // Reduce output callbacks for large assets without enlarging the
          // buffer for small responses or streams with an unknown length.
          chunkSize: contentLength > 512 * 1024 ? 64 * 1024 : undefined,
        });

        gzip.on('data', (chunk) => {
          if (!write(chunk)) {
            gzip!.pause();
          }
        });

        on('drain', () => gzip!.resume());
        on('close', () => gzip!.destroy());

        gzip.on('end', () => {
          end();
        });

        for (const listener of listeners) {
          gzip.on(...listener);
        }
      } else {
        for (const listener of listeners) {
          on.apply(res, listener);
        }
      }

      const statusCode = writeHeadStatus ?? res.statusCode;

      if (writeHeadMessage !== undefined) {
        writeHead(statusCode, writeHeadMessage);
      } else {
        writeHead(statusCode);
      }
    };

    res.writeHead = (
      status: number,
      reason?: string | WriteHeadHeaders,
      headers?: WriteHeadHeaders,
    ) => {
      writeHeadStatus = status;
      writeHeadMessage = typeof reason === 'string' ? reason : undefined;

      const resolvedHeaders = typeof reason === 'string' ? headers : reason;
      if (resolvedHeaders) {
        setWriteHeadHeaders(res, resolvedHeaders);
      }

      return res;
    };

    res.write = (...args: any[]) => {
      start();
      return gzip
        ? gzip.write(...(args as Parameters<typeof write>))
        : write.apply(res, args as Parameters<typeof write>);
    };

    res.end = (...args: any[]) => {
      start();
      if (gzip) {
        gzip.end(...(args as Parameters<typeof gzip.end>));
        return res;
      }

      return end.apply(res, args as Parameters<typeof end>);
    };

    res.on = (type: string | symbol, listener: (...args: any[]) => void) => {
      if (started) {
        if (!gzip || type !== 'drain') {
          on(type, listener);
        } else {
          gzip.on(type, listener);
        }
      } else {
        // store listeners until start
        listeners.push([type, listener]);
      }
      return res;
    };

    next();
  };
}
