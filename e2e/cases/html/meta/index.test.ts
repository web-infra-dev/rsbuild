import { expect, test } from '@e2e/helper';
import { getFileContent, normalizeEol } from '@rstackjs/test-utils';

test('should not inject charset meta if template already contains it', async ({
  build,
}) => {
  const rsbuild = await build();
  const files = rsbuild.getDistFiles();

  const html = getFileContent(files, 'index.html');
  expect(normalizeEol(html)).toEqual(`<!doctype html>
<html>
  <head>
    <title>Page Title</title>
    <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"><script defer src="/static/js/index.js"></script></head>
  <body>
    <div id="root"></div>
  </body>
</html>
`);
});

test('should generate meta tags via function for each entry', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      source: {
        entry: {
          foo: './src/index.js',
          bar: './src/index.js',
        },
      },
      html: {
        meta({ entryName }) {
          return {
            description: `${entryName} page`,
            'og:title': {
              property: 'og:title',
              content: entryName,
            },
          };
        },
      },
    },
  });
  const files = rsbuild.getDistFiles();

  const fooHtml = getFileContent(files, 'foo.html');
  expect(fooHtml).toContain('<meta name="description" content="foo page">');
  expect(fooHtml).toContain('<meta property="og:title" content="foo">');

  const barHtml = getFileContent(files, 'bar.html');
  expect(barHtml).toContain('<meta name="description" content="bar page">');
  expect(barHtml).toContain('<meta property="og:title" content="bar">');
});

test('should recognize charset attributes with different HTML syntax', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      source: {
        entry: {
          unquoted: './src/index.js',
          spaced: './src/index.js',
          attributes: './src/index.js',
        },
      },
      html: {
        template: ({ entryName }) => `./src/${entryName}.html`,
      },
    },
  });
  const files = rsbuild.getDistFiles();

  for (const entryName of ['unquoted', 'spaced']) {
    const html = getFileContent(files, `${entryName}.html`);
    expect(html.match(/<meta\b[^>]*\scharset\s*=[^>]*>/gi)).toHaveLength(1);
  }

  expect(getFileContent(files, 'unquoted.html')).toContain(
    '<meta charset=utf-8>',
  );
  expect(getFileContent(files, 'spaced.html')).toContain(
    "<meta charset = 'utf-8'>",
  );
  expect(getFileContent(files, 'attributes.html')).toContain(
    '<meta charset="utf-8">',
  );
});

test('should keep the charset meta within the first 1024 bytes of a long head', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      html: {
        template: './src/long-head.html',
      },
    },
  });

  const html = getFileContent(rsbuild.getDistFiles(), 'index.html');
  const charsetIndex = html.indexOf('<meta charset="utf-8">');

  expect(charsetIndex).toBeGreaterThanOrEqual(0);
  expect(charsetIndex).toBeLessThan(1024);
  expect(html.match(/<meta\b[^>]*\scharset\s*=[^>]*>/gi)).toHaveLength(1);
});

test('should keep the charset when tools.htmlPlugin removes the template', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      tools: {
        htmlPlugin: (options) => ({ ...options, template: undefined }),
      },
    },
  });

  const html = getFileContent(rsbuild.getDistFiles(), 'index.html');
  expect(html.match(/<meta charset="utf-8">/g)).toHaveLength(1);
});
