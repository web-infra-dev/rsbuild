import type { Rspack } from '@rsbuild/core';
import resolveUrlLoader from '../compiled/resolve-url-loader/index.js';

/**
 * `resolve-url-loader` parses the whole stylesheet with PostCSS,
 * which is only needed when there is a `url()` to rewrite.
 */
export default function (
  this: Rspack.LoaderContext,
  content: string,
  sourceMap?: string | Rspack.RawSourceMap,
): string | void {
  if (!/url\s*\(/.test(content)) {
    return content;
  }
  return (resolveUrlLoader as Rspack.LoaderDefinitionFunction).call(
    this,
    content,
    sourceMap,
  ) as string | void;
}
