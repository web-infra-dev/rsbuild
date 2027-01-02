import type { HtmlBasicTag } from '../types';

export const isNonceTag = (tag: HtmlBasicTag): boolean =>
  tag.tag === 'script' ||
  tag.tag === 'style' ||
  (tag.tag === 'link' &&
    tag.attrs?.rel === 'preload' &&
    tag.attrs?.as === 'script');

// The encoding declaration must be serialized entirely within the first 1024
// bytes of the document, otherwise browsers fall back to encoding sniffing.
// @see https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta#charset
const CHARSET_LIMIT = 1024;

// Match a whole `<meta ... charset=...>` tag. Quoted attribute values are
// skipped as a unit so a `>` inside them does not end the tag early.
const CHARSET_META_TAG =
  /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*?\scharset\s*=(?:[^>"']|"[^"]*"|'[^']*')*>/i;

/**
 * HtmlRspackPlugin injects meta tags just before `</head>`. When a custom
 * template has more than 1024 bytes in its `<head>`, the injected charset meta
 * ends up too late to be effective. Move it to the start of `<head>` in that
 * case. Documents that already comply are returned untouched so short
 * templates keep their existing output.
 */
export const ensureCharsetWithinFirstBytes = (html: string): string => {
  const match = CHARSET_META_TAG.exec(html);

  if (!match || match.index + match[0].length <= CHARSET_LIMIT) {
    return html;
  }

  const tag = match[0];
  const withoutTag =
    html.slice(0, match.index) + html.slice(match.index + tag.length);
  const headOpen = /<head\b[^>]*>/i.exec(withoutTag);

  // Without an explicit `<head>` there is no safe place to relocate the tag.
  if (!headOpen) {
    return html;
  }

  const insertAt = headOpen.index + headOpen[0].length;
  return withoutTag.slice(0, insertAt) + tag + withoutTag.slice(insertAt);
};
