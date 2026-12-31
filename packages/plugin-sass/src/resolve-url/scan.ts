import { type CSSToken, tokenizer, TokenType } from '@csstools/css-tokenizer';

export type SassUrl = {
  url: string;
  start: number;
  end: number;
  quote: string;
  value: number;
  property: number;
  selector: number;
};

/** Visit URL tokens in declarations, including nested functions such as image-set(). */
export function* scanUrls(css: string): Generator<SassUrl> {
  const { nextToken, endOfFile } = tokenizer({ css });
  const selectors: number[] = [];
  let first: CSSToken | undefined;
  let previous: CSSToken | undefined;
  let property = -1;
  let value = -1;
  let parenDepth = 0;

  while (!endOfFile()) {
    const token = nextToken();
    const type = token[0];
    if (type === TokenType.Whitespace || type === TokenType.Comment) {
      continue;
    }

    // CSS if() separates its branches with semicolons.
    if (type === TokenType.Function || type === TokenType.OpenParen) {
      parenDepth++;
    } else if (type === TokenType.CloseParen) {
      parenDepth--;
    }

    if (
      type === TokenType.OpenCurly ||
      type === TokenType.CloseCurly ||
      (type === TokenType.Semicolon && parenDepth === 0)
    ) {
      if (type === TokenType.OpenCurly) {
        selectors.push(first?.[2] ?? token[2]);
      } else if (type === TokenType.CloseCurly) {
        selectors.pop();
      }
      first = undefined;
      previous = undefined;
      property = -1;
      value = -1;
      continue;
    }

    first ??= token;
    if (property === -1) {
      if (
        type === TokenType.Colon &&
        selectors.length &&
        previous === first &&
        first[0] === TokenType.Ident
      ) {
        property = first[2];
      }
    } else {
      if (value === -1) {
        value = token[2];
      }
      // Unquoted URLs are a single token. Quoted URLs are a function
      // followed by a string, which must not be confused with content text.
      if (
        (token[0] === TokenType.URL ||
          (token[0] === TokenType.String &&
            previous?.[0] === TokenType.Function &&
            previous[4].value.toLowerCase() === 'url')) &&
        token[4].value.startsWith('.')
      ) {
        yield {
          url: token[4].value,
          start: token[2],
          end: token[3] + 1,
          quote: type === TokenType.String ? token[1][0] : '',
          value,
          property,
          selector: selectors[selectors.length - 1],
        };
      }
    }
    previous = token;
  }
}
