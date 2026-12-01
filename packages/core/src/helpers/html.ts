import type { HtmlBasicTag } from '../types';

export const isNonceTag = (tag: HtmlBasicTag): boolean =>
  tag.tag === 'script' ||
  tag.tag === 'style' ||
  (tag.tag === 'link' &&
    tag.attrs?.rel === 'preload' &&
    tag.attrs?.as === 'script');

/** HTML encoding sniffing window, in UTF-8 bytes. */
export const ENCODING_SNIFFING_WINDOW = 1024;

// Attribute names are matched outside quoted values, same approach as the
// template charset check in pluginHtml.
const CHARSET_META_REGEXP =
  /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*?\scharset\s*=(?:[^>"']|"[^"]*"|'[^']*')*>/i;
const HEAD_OPEN_REGEXP = /<head\b(?:[^>"']|"[^"]*"|'[^']*')*>/i;
const HTML_OPEN_REGEXP = /<html\b(?:[^>"']|"[^"]*"|'[^']*')*>/i;
const DOCTYPE_REGEXP = /<!DOCTYPE[^>]*>/i;

const byteLengthUntil = (html: string, index: number): number =>
  Buffer.byteLength(html.slice(0, index), 'utf8');

const getCharsetInsertionIndex = (html: string): number => {
  const head = HEAD_OPEN_REGEXP.exec(html);
  if (head) {
    return head.index + head[0].length;
  }

  const htmlTag = HTML_OPEN_REGEXP.exec(html);
  if (htmlTag) {
    return htmlTag.index + htmlTag[0].length;
  }

  const doctype = DOCTYPE_REGEXP.exec(html);
  if (doctype) {
    return doctype.index + doctype[0].length;
  }

  return 0;
};

/**
 * Move an existing charset meta element so it is fully serialized within
 * the first 1024 bytes of the document. Does not insert a charset tag
 * when the HTML does not already have one.
 */
export const ensureCharsetWithinSniffingWindow = (html: string): string => {
  const match = CHARSET_META_REGEXP.exec(html);
  if (!match) {
    return html;
  }

  const tag = match[0];
  const end = match.index + tag.length;
  if (byteLengthUntil(html, end) <= ENCODING_SNIFFING_WINDOW) {
    return html;
  }

  const without = html.slice(0, match.index) + html.slice(end);
  const insertAt = getCharsetInsertionIndex(without);
  return without.slice(0, insertAt) + tag + without.slice(insertAt);
};
