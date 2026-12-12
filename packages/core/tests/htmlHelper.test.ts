import { logger, type NormalizedConfig } from '../src';
import { ensureCharsetWithinFirstBytes } from '../src/helpers/html';
import { getHTMLPathByEntry } from '../src/initPlugins';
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

describe('ensureCharsetWithinFirstBytes', () => {
  it('should leave a compliant document untouched', () => {
    const html =
      '<!doctype html><html><head><title>Page</title><meta charset="utf-8"></head><body></body></html>';

    expect(ensureCharsetWithinFirstBytes(html)).toBe(html);
  });

  it('should move the charset meta to the start of head when it falls after 1024 bytes', () => {
    // Simulates the tags injected by HtmlRspackPlugin before `</head>`.
    const html = `<!doctype html><html><head>${'x'.repeat(1100)}<meta charset="utf-8"></head><body></body></html>`;

    expect(html.indexOf('<meta charset="utf-8">')).toBeGreaterThan(1024);

    const result = ensureCharsetWithinFirstBytes(html);

    expect(result.indexOf('<meta charset="utf-8">')).toBeLessThan(1024);
    expect(result).toContain('<head><meta charset="utf-8">');
    expect(result.match(/<meta charset="utf-8">/g)).toHaveLength(1);
    expect(result).toContain('x'.repeat(1100));
  });

  it('should keep the whole tag when an attribute value contains ">"', () => {
    const html = `<!doctype html><html><head>${'x'.repeat(1100)}<meta charset="utf-8" content="a>b"></head><body></body></html>`;

    const result = ensureCharsetWithinFirstBytes(html);

    expect(result).toContain('<head><meta charset="utf-8" content="a>b">');
    expect(result.indexOf('<meta charset="utf-8"')).toBeLessThan(1024);
  });

  it('should not change documents without a charset meta or without a head', () => {
    const noCharset = `<!doctype html><html><head>${'x'.repeat(1100)}</head></html>`;
    expect(ensureCharsetWithinFirstBytes(noCharset)).toBe(noCharset);

    const noHead = `${'x'.repeat(1100)}<meta charset="utf-8">`;
    expect(ensureCharsetWithinFirstBytes(noHead)).toBe(noHead);
  });
});
