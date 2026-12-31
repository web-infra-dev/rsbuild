import type { Rspack } from '@rsbuild/core';
import { createUrlResolver } from './resolve-url/resolve.js';
import { scanUrls } from './resolve-url/scan.js';

function collectEdits(
  loader: Rspack.LoaderContext,
  content: string,
  sourceMap?: string | Rspack.RawSourceMap,
) {
  // Avoid tokenizing stylesheets containing only aliases, data URIs or fragments.
  if (!/url\(\s*['"]?[.\\]/i.test(content)) {
    return;
  }

  // A stylesheet sourced entirely from the entry needs no URL rebasing.
  if (
    typeof sourceMap !== 'string' &&
    sourceMap?.sources.length === 1 &&
    sourceMap.sources[0] === loader.resourcePath
  ) {
    return;
  }

  const edits: { start: number; end: number; text: string }[] = [];
  let resolve: ReturnType<typeof createUrlResolver> | undefined;
  for (const match of scanUrls(content)) {
    if (!sourceMap) {
      throw new Error(
        'Rewriting relative URLs requires a source map from sass-loader.',
      );
    }
    resolve ??= createUrlResolver(loader, content, sourceMap);
    const text = resolve(match);
    if (text !== undefined) {
      edits.push({ start: match.start, end: match.end, text });
    }
  }

  return edits;
}

export default function resolveUrlLoader(
  this: Rspack.LoaderContext<{ sourceMap: boolean }>,
  content: string,
  sourceMap?: string | Rspack.RawSourceMap,
): string | void {
  const { sourceMap: outputMap } = this.getOptions();
  const edits = collectEdits(this, content, sourceMap);
  if (!edits?.length || !sourceMap) {
    if (outputMap) {
      return this.callback(null, content, sourceMap);
    }
    return content;
  }

  if (outputMap) {
    const { SourceMapSource, ReplaceSource } = this._compiler.rspack.sources;
    const source = new ReplaceSource(
      new SourceMapSource(content, this.resourcePath, sourceMap),
    );
    for (const { start, end, text } of edits) {
      source.replace(start, end - 1, text);
    }
    const result = source.sourceAndMap();
    return this.callback(
      null,
      result.source,
      result.map as Rspack.RawSourceMap,
    );
  }

  let css = '';
  let offset = 0;
  for (const { start, end, text } of edits) {
    css += content.slice(offset, start) + text;
    offset = end;
  }
  return css + content.slice(offset);
}
