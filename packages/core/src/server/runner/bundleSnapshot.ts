import { fileURLToPath, pathToFileURL } from 'node:url';
import type { BundleReader } from './type';

const TRAILING_SOURCE_MAP_COMMENT =
  /(?:^|\r?\n)[\t ]*(?:\/\/[#@][\t ]*sourceMappingURL=(\S+)|\/\*[#@][\t ]*sourceMappingURL=([^*\s]+)[\t ]*\*\/)[\t ]*(?=\s*$)/;

/** Resolve external maps relative to the emitted chunk, including custom map filenames. */
const getSourceMapLocation = (
  file: string,
  source: string,
): string | undefined => {
  if (!source.includes('sourceMappingURL=')) {
    return;
  }
  const match = TRAILING_SOURCE_MAP_COMMENT.exec(source);
  const url = match?.[1] ?? match?.[2];
  if (!url) {
    return;
  }
  if (/^data:/i.test(url)) {
    return `data:${url.slice(5)}`;
  }
  try {
    const resolved = new URL(url, pathToFileURL(file));
    return resolved.protocol === 'file:' ? fileURLToPath(resolved) : undefined;
  } catch {
    // An invalid map URL in one chunk must not prevent loading other entries.
    return;
  }
};

const SOURCE_MAP_DATA_URL =
  /^data:application\/json(?:;charset=[^;,]+)?(?:(;base64))?,(.*)$/i;

export const readSourceMap = (
  file: string,
  source: string,
  readFileSync: BundleReader['readFileSync'],
): string | undefined => {
  const location = getSourceMapLocation(file, source);
  if (!location || !location.startsWith('data:')) {
    return location && readFileSync(location);
  }
  const data = SOURCE_MAP_DATA_URL.exec(location);
  if (data) {
    return data[1]
      ? Buffer.from(data[2], 'base64').toString()
      : decodeURIComponent(data[2]);
  }
};

export const createBundleSnapshot = (
  chunks: ReadonlySet<string>,
  readFileSync: BundleReader['readFileSync'],
): BundleReader => {
  const files = new Map<string, string | Error>();
  // A missing lazy chunk or map should only fail the request that uses it.
  const capture = (file: string) => {
    try {
      const source = readFileSync(file);
      files.set(file, source);
      return source;
    } catch (error) {
      files.set(
        file,
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  };
  for (const file of chunks) {
    if (/\.(?:css|wasm|map)$/i.test(file)) {
      continue;
    }
    const source = capture(file);
    if (!source) {
      continue;
    }
    const map = getSourceMapLocation(file, source);
    if (map && !map.startsWith('data:') && !files.has(map)) {
      capture(map);
    }
  }
  return {
    isBundleOutput: (file) => chunks.has(file),
    readFileSync(file) {
      const value = files.get(file);
      if (value instanceof Error) {
        throw value;
      }
      if (value === undefined) {
        throw new Error(`Missing file in bundle snapshot: ${file}`);
      }
      return value;
    },
  };
};
