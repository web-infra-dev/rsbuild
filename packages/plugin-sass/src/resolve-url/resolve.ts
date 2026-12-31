import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type SourceMapInput,
  TraceMap,
  traceSegment,
} from '@jridgewell/trace-mapping';
import type { Rspack } from '@rsbuild/core';
import type { SassUrl } from './scan.js';

function createDirectoryLookup(
  css: string,
  map: Rspack.RawSourceMap,
  directories: (string | undefined)[],
): (offset: number) => string | undefined {
  const trace = new TraceMap(map as SourceMapInput);
  const lines = [0];
  for (let i = css.indexOf('\n'); i !== -1; i = css.indexOf('\n', i + 1)) {
    lines.push(i + 1);
  }

  return (offset) => {
    let line = 0;
    let high = lines.length;
    while (line + 1 < high) {
      const mid = (line + high) >>> 1;
      if (lines[mid] <= offset) {
        line = mid;
      } else {
        high = mid;
      }
    }
    const segment = traceSegment(trace, line, offset - lines[line]);
    const index = segment?.[1];
    return index === undefined ? undefined : directories[index];
  };
}

function createBaseResolver(
  loader: Rspack.LoaderContext,
  css: string,
  map: Rspack.RawSourceMap,
): (match: SassUrl, pathname: string) => string | undefined {
  // Use sass-loader's original paths so drive letters and UNC paths aren't
  // interpreted as URLs.
  const directories = map.sources.map((source) => {
    if (source?.startsWith('file:')) {
      return path.dirname(fileURLToPath(source));
    }
    return source && path.isAbsolute(source) ? path.dirname(source) : undefined;
  });
  if (directories.length === 1) {
    return () => directories[0];
  }

  const lookup = createDirectoryLookup(css, map, directories);
  const checked = new Map<string, boolean>();

  // Watch both the selected file and missing higher-priority candidates.
  // Either may change which directory wins on the next build.
  const isFile = (file: string) => {
    const cached = checked.get(file);
    if (cached !== undefined) {
      return cached;
    }
    let exists = false;
    try {
      exists = loader.fs.statSync!(file).isFile();
    } catch {
      // The input file system may throw for missing files.
    }
    if (exists) {
      loader.addDependency(file);
    } else {
      loader.addMissingDependency(file);
    }
    checked.set(file, exists);
    return exists;
  };

  return ({ start, value, property, selector }, pathname) => {
    // A mixin can define the property in a different file from the selector.
    // Preserve resolve-url-loader's lookup order and first-candidate fallback.
    const dirs = [
      lookup(start),
      start === value ? undefined : lookup(value),
      lookup(property),
      lookup(selector),
    ];
    const first = dirs.find(Boolean);
    if (loader.fs.statSync && dirs.some((dir) => dir && dir !== first)) {
      for (const dir of dirs) {
        if (dir && isFile(path.resolve(dir, pathname))) {
          return dir;
        }
      }
    }
    return first;
  };
}

export function createUrlResolver(
  loader: Rspack.LoaderContext,
  css: string,
  map: string | Rspack.RawSourceMap,
): (match: SassUrl) => string | undefined {
  const resolveBase = createBaseResolver(
    loader,
    css,
    typeof map === 'string' ? (JSON.parse(map) as Rspack.RawSourceMap) : map,
  );
  const entryDir = path.dirname(loader.resourcePath);

  return (match) => {
    const { url, quote } = match;
    const index = url.search(/[?#]/);
    const pathname = index < 0 ? url : url.slice(0, index);
    const base = resolveBase(match, pathname);
    if (!base) {
      throw new Error('Cannot determine the Sass source for url(' + url + ').');
    }

    if (base === entryDir) {
      return;
    }

    let relative = path
      .relative(entryDir, path.resolve(base, pathname))
      .replaceAll('\\', '/');
    if (!relative.startsWith('../') && !path.isAbsolute(relative)) {
      relative = './' + relative;
    }

    const result = relative + url.slice(pathname.length);
    if (result === url) {
      return;
    }
    const escaped = result.replace(/["'\\]/g, '\\$&');
    if (quote) {
      return quote + escaped + quote;
    }
    return /[\s()]/.test(result)
      ? 'url("' + escaped + '")'
      : 'url(' + escaped + ')';
  };
}
