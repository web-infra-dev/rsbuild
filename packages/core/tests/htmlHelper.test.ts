import { logger, type NormalizedConfig } from '../src';
import { getHTMLPathByEntry } from '../src/initPlugins';
import {
  ENCODING_SNIFFING_WINDOW,
  ensureCharsetWithinSniffingWindow,
} from '../src/helpers/html';
import { hasTitle } from '../src/rspack-plugins/RsbuildHtmlPlugin';

test('should detect HTML title via "hasTitle" correctly', () => {
  expect(hasTitle()).toEqual(false);
  expect(hasTitle('<title></title>')).toEqual(true);
  expect(hasTitle('<title>hello</title>')).toEqual(true);
  expect(hasTitle('<title  ></title>')).toEqual(true);
  expect(hasTitle('<title></title  >')).toEqual(true);
  expect(hasTitle('<title >hello</title  >')).toEqual(true);
  expect(hasTitle('<html><head></head><body></body></html>')).toEqual(false);
  expect(
    hasTitle(
      '<html><head><title>Page Title</title></head><body></body></html>',
    ),
  ).toEqual(true);
  expect(
    hasTitle(
      '<html>\n<head>\n<title>\nPage Title\n</title>\n</head>\n<body></body>\n</html>',
    ),
  ).toEqual(true);
});

describe('getHTMLPathByEntry', () => {
  it('should use distPath.html as the folder', () => {
    const htmlPath = getHTMLPathByEntry(
      'main',
      {
        output: {
          distPath: {
            html: 'my-html',
          },
          filename: {},
          filenameHash: {},
        },
        html: {
          outputStructure: 'nested',
        },
      } as NormalizedConfig,
      logger,
    );

    expect(htmlPath).toEqual('my-html/main/index.html');
  });

  it('should allow disabling html folder', () => {
    const htmlPath = getHTMLPathByEntry(
      'main',
      {
        output: {
          distPath: {
            html: 'html',
          },
          filename: {},
          filenameHash: {},
        },
        html: {
          outputStructure: 'flat',
        },
      } as NormalizedConfig,
      logger,
    );

    expect(htmlPath).toEqual('html/main.html');
  });
});

const charsetEndOffset = (html: string): number | undefined => {
  const match =
    /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*?\scharset\s*=(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(
      html,
    );
  if (!match) {
    return undefined;
  }
  return Buffer.byteLength(
    html.slice(0, match.index + match[0].length),
    'utf8',
  );
};

const largeHead = (suffix = ''): string => {
  const filler = '<meta name="foo" content="bar">'.repeat(40);
  return `<!DOCTYPE html><html><head>${filler}${suffix}</head><body></body></html>`;
};

describe('ensureCharsetWithinSniffingWindow', () => {
  it('leaves HTML without a charset tag unchanged', () => {
    const html = largeHead();
    expect(ensureCharsetWithinSniffingWindow(html)).toEqual(html);
  });

  it('leaves an already early charset tag in place', () => {
    const html =
      '<!DOCTYPE html><html><head><title>Page Title</title><meta charset="utf-8" /></head><body></body></html>';
    expect(ensureCharsetWithinSniffingWindow(html)).toEqual(html);
  });

  it('does not treat charset text inside a quoted attribute as a declaration', () => {
    const html = largeHead('<meta name="note" content="charset=utf-8">');
    expect(ensureCharsetWithinSniffingWindow(html)).toEqual(html);
  });

  it('moves a late injected charset to the start of head', () => {
    const html = largeHead('<meta charset="utf-8">');
    expect(charsetEndOffset(html)!).toBeGreaterThan(ENCODING_SNIFFING_WINDOW);

    const next = ensureCharsetWithinSniffingWindow(html);
    expect(next.match(/<meta\b[^>]*\scharset\s*=[^>]*>/gi)).toHaveLength(1);
    expect(next).toContain('<head><meta charset="utf-8">');
    expect(charsetEndOffset(next)!).toBeLessThanOrEqual(
      ENCODING_SNIFFING_WINDOW,
    );
  });

  it('preserves late charset syntax when moving the tag', () => {
    const html = largeHead("<meta charset = 'utf-8'>");
    const next = ensureCharsetWithinSniffingWindow(html);
    expect(next).toContain("<head><meta charset = 'utf-8'>");
    expect(next).not.toContain("<meta charset = 'utf-8'></head>");
    expect(charsetEndOffset(next)!).toBeLessThanOrEqual(
      ENCODING_SNIFFING_WINDOW,
    );
  });

  it('moves a charset that is only past the window because of multi-byte characters', () => {
    const prefix = '测'.repeat(500);
    const html = `<!DOCTYPE html><html><head><title>${prefix}</title><meta charset="utf-8"></head><body></body></html>`;
    expect(charsetEndOffset(html)!).toBeGreaterThan(ENCODING_SNIFFING_WINDOW);

    const next = ensureCharsetWithinSniffingWindow(html);
    expect(
      next.startsWith('<!DOCTYPE html><html><head><meta charset="utf-8">'),
    ).toBe(true);
    expect(charsetEndOffset(next)!).toBeLessThanOrEqual(
      ENCODING_SNIFFING_WINDOW,
    );
  });
});
