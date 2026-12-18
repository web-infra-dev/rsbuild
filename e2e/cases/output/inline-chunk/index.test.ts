import { expect, gotoPage, test } from '@e2e/helper';
import { findFiles, getFileContent } from '@rstackjs/test-utils';
import type { ToolsConfig } from '@rsbuild/core';

// use source-map for easy to test. By default, Rsbuild use hidden-source-map
const toolsConfig: ToolsConfig = {
  bundlerChain: (chain) => {
    chain.devtool('source-map');
  },
};

test('should inline all scripts and emit all source maps', async ({
  page,
  buildPreview,
}) => {
  const rsbuild = await buildPreview({
    config: {
      source: {
        entry: {
          index: './src/index.js',
          another: './src/another.js',
        },
      },
      output: {
        inlineScripts: true,
      },
      tools: toolsConfig,
    },
  });

  // test runtime
  expect(await page.evaluate('window.test')).toBe('aaaa');

  const files = rsbuild.getDistFiles({ sourceMaps: true });

  // no entry chunks or runtime chunks in output
  expect(
    findFiles(
      files,
      (fileName) => fileName.endsWith('.js') && !fileName.includes('/async/'),
    ).length,
  ).toEqual(0);

  // all source maps in output
  expect(findFiles(files, '.js.map')).toHaveLength(3);
});

test('should inline scripts when matching a RegExp', async ({ build }) => {
  const rsbuild = await build({
    config: {
      output: {
        inlineScripts: /\/index\.\w+\.js$/,
      },
      tools: toolsConfig,
    },
  });
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  // no index.js in output
  expect(findFiles(files, '/index.js')).toHaveLength(0);

  // all source maps in output
  expect(findFiles(files, '.js.map').length).toBeGreaterThanOrEqual(2);
});

test('should inline scripts based on filename and size', async ({ build }) => {
  const rsbuild = await build({
    config: {
      output: {
        inlineScripts({ size, name }) {
          return name.includes('index') && size < 10000;
        },
      },
      tools: toolsConfig,
    },
  });
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  // no index.js in output
  expect(findFiles(files, '/index.js')).toHaveLength(0);

  // all source maps in output
  expect(findFiles(files, '.js.map').length).toBeGreaterThanOrEqual(2);
});

test('should inline styles when matching a RegExp', async ({ build }) => {
  const rsbuild = await build({
    config: {
      output: {
        inlineStyles: /\/index\.\w+\.css$/,
      },
      tools: toolsConfig,
    },
  });
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  // no index.css in output
  expect(findFiles(files, '/index.css')).toHaveLength(0);
});

test('should inline styles based on filename and size', async ({ build }) => {
  const rsbuild = await build({
    config: {
      output: {
        inlineStyles({ size, name }) {
          return name.includes('index') && size < 1000;
        },
      },
      tools: toolsConfig,
    },
  });
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  // no index.css in output
  expect(findFiles(files, '/index.css')).toHaveLength(0);
});

test('should not inline styles by default in dev', async ({ page, dev }) => {
  await dev({
    config: {
      tools: toolsConfig,
    },
  });

  // index.css in page
  await expect(
    page.evaluate(
      `document.querySelectorAll('link[href*="index.css"]').length`,
    ),
  ).resolves.toEqual(1);
});

test('should inline styles in dev when matching a RegExp', async ({
  page,
  dev,
}) => {
  await dev({
    config: {
      output: {
        inlineStyles: {
          enable: true,
          test: /\.css$/,
        },
      },
      tools: toolsConfig,
    },
  });

  // no index.css in page
  await expect(
    page.evaluate(
      `document.querySelectorAll('link[href*="index.css"]').length`,
    ),
  ).resolves.toEqual(0);
});

test('should inline styles in dev based on filename and size', async ({
  page,
  dev,
}) => {
  await dev({
    config: {
      output: {
        inlineStyles: {
          enable: true,
          test({ size, name }: { size: number; name: string }) {
            return name.includes('index') && size < 1000;
          },
        },
      },
      tools: toolsConfig,
    },
  });

  // no index.css in page
  await expect(
    page.evaluate(
      `document.querySelectorAll('link[href*="index.css"]').length`,
    ),
  ).resolves.toEqual(0);
});

test('should not inline scripts when disabled', async ({ build }) => {
  const rsbuild = await build({
    config: {
      output: {
        inlineScripts: {
          enable: false,
          test: /\.js$/,
        },
      },
      tools: toolsConfig,
    },
  });
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  // all index.js in output
  expect(findFiles(files, '/index.js')).toHaveLength(1);

  // all source maps in output
  expect(findFiles(files, '.js.map').length).toBeGreaterThanOrEqual(2);
});

test('should not inline styles when disabled', async ({ build }) => {
  const rsbuild = await build({
    config: {
      output: {
        inlineStyles: {
          enable: false,
          test: /\.css$/,
        },
      },
      tools: toolsConfig,
    },
  });
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  // all index.css in output
  expect(findFiles(files, '/index.css')).toHaveLength(1);
});

test('should inline assets in build when enable is auto', async ({ build }) => {
  const rsbuild = await build({
    config: {
      output: {
        inlineScripts: {
          enable: 'auto',
          test: /\.js$/,
        },
        inlineStyles: {
          enable: 'auto',
          test: /\.css$/,
        },
      },
      tools: toolsConfig,
    },
  });
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  // no index.js in output
  expect(findFiles(files, '/index.js')).toHaveLength(0);

  // all source maps in output
  expect(findFiles(files, '.js.map').length).toBeGreaterThanOrEqual(2);

  // no index.css in output
  expect(findFiles(files, '/index.css')).toHaveLength(0);
});

test('should not inline assets in dev when enable is auto', async ({
  page,
  dev,
}) => {
  await dev({
    config: {
      output: {
        inlineScripts: {
          enable: 'auto',
          test: /\.js$/,
        },
        inlineStyles: {
          enable: 'auto',
          test: /\.css$/,
        },
      },
      tools: toolsConfig,
    },
  });

  // all index.js in page
  await expect(
    page.evaluate(
      `document.querySelectorAll('script[src*="index.js"]').length`,
    ),
  ).resolves.toEqual(1);

  // all index.css in page
  await expect(
    page.evaluate(
      `document.querySelectorAll('link[href*="index.css"]').length`,
    ),
  ).resolves.toEqual(1);
});

test('should not inline scripts or styles in dev by default when enable is unset', async ({
  page,
  dev,
}) => {
  await dev({
    config: {
      tools: toolsConfig,
      output: {
        inlineStyles: true,
        inlineScripts: /\.js$/,
      },
    },
  });

  // all index.js in page
  await expect(
    page.evaluate(
      `document.querySelectorAll('script[src*="index.js"]').length`,
    ),
  ).resolves.toEqual(1);

  // all index.css in page
  await expect(
    page.evaluate(
      `document.querySelectorAll('link[href*="index.css"]').length`,
    ),
  ).resolves.toEqual(1);
});

test('should inline assets independently for multiple environments', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      environments: {
        web: {
          source: {
            entry: {
              index: './src/index.js',
            },
          },
          output: {
            filenameHash: false,
            distPath: { root: 'dist/web' },
            inlineScripts: true,
            inlineStyles: true,
          },
        },
        web1: {
          source: {
            entry: {
              index: './src/index.js',
            },
          },
          output: {
            filenameHash: false,
            distPath: { root: 'dist/web1' },
            inlineScripts: true,
            inlineStyles: true,
          },
        },
      },
      tools: toolsConfig,
    },
  });

  const files = rsbuild.getDistFiles();

  const getHtml = (root: string) => {
    const htmlPath = Object.keys(files).find(
      (file) => file.includes(root) && file.endsWith('/index.html'),
    );
    expect(htmlPath).toBeTruthy();
    return files[htmlPath!];
  };

  const webHtml = getHtml('/dist/web/');
  const web1Html = getHtml('/dist/web1/');

  expect(webHtml).toContain('window.test');
  expect(web1Html).toContain('window.test');

  const countJs = (root: string) =>
    findFiles(
      files,
      (file) =>
        file.includes(root) &&
        file.endsWith('.js') &&
        !file.includes('/async/'),
    ).length;

  const countCss = (root: string) =>
    findFiles(files, (file) => file.includes(root) && file.endsWith('.css'))
      .length;

  expect(countJs('/dist/web/')).toEqual(0);
  expect(countJs('/dist/web1/')).toEqual(0);
  expect(countCss('/dist/web/')).toEqual(0);
  expect(countCss('/dist/web1/')).toEqual(0);
});

test('should rebase source map annotations and preserve sourceMappingURL literals', async ({
  build,
}) => {
  const assetPrefix = 'https://example.com/base/';
  const rsbuild = await build({
    config: {
      source: {
        entry: { index: './src/source-map.js' },
      },
      output: {
        filenameHash: false,
        inlineScripts: true,
        inlineStyles: true,
        sourceMap: true,
        assetPrefix,
      },
    },
  });

  const html = getFileContent(rsbuild.getDistFiles(), '/index.html');
  expect(html).toContain('# sourceMappingURL=js-literal');
  expect(html).toContain('# sourceMappingURL=css-literal');
  expect(html).toContain(
    `//# sourceMappingURL=${assetPrefix}static/js/index.js.map`,
  );
  expect(html).toContain(
    `/*# sourceMappingURL=${assetPrefix}static/css/index.css.map`,
  );
});

for (const { js, entryMaps } of [
  { js: 'hidden-source-map', entryMaps: 0 },
  { js: 'hidden-nosources-source-map', entryMaps: 1 },
] as const) {
  test(`should handle ${js} for inlined scripts and async chunks`, async ({
    build,
  }) => {
    const rsbuild = await build({
      config: {
        css: true,
        output: {
          filenameHash: false,
          inlineScripts: true,
          sourceMap: { js, css: false },
        },
      },
    });

    const files = rsbuild.getDistFiles({ sourceMaps: true });
    expect(findFiles(files, '/index.js')).toHaveLength(0);
    expect(findFiles(files, '/index.js.map')).toHaveLength(entryMaps);
    expect(findFiles(files, '/foo.js.map')).toHaveLength(1);
  });
}

test('should respect the CSS devtool override when inlining scripts and styles', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      css: true,
      output: {
        filenameHash: false,
        inlineScripts: true,
        inlineStyles: true,
        assetPrefix: '/assets/',
      },
      tools: {
        rspack: {
          devtool: [
            { type: 'all', use: 'source-map' },
            { type: 'css', use: 'hidden-source-map' },
          ],
        },
      },
    },
  });

  const files = rsbuild.getDistFiles({ sourceMaps: true });
  expect(getFileContent(files, '/index.html')).toContain(
    '//# sourceMappingURL=/assets/static/js/index.js.map',
  );
  expect(findFiles(files, '/index.js.map')).toHaveLength(1);
  expect(findFiles(files, '.css.map')).toHaveLength(0);
});

test('should load the source map of an inlined stylesheet when JS source maps are disabled', async ({
  build,
  page,
}) => {
  const rsbuild = await build({
    runServer: true,
    config: {
      css: true,
      output: {
        distPath: { html: 'pages' },
        filename: { css: 'nested/[name].css' },
        inlineStyles: true,
        sourceMap: { js: false, css: true },
      },
    },
  });

  await gotoPage(page, rsbuild, 'pages/index');
  const css = await page.locator('style').innerText();
  const mapUrl = css.match(/sourceMappingURL=([^\s*]+)/)?.[1];
  expect(mapUrl).toBeTruthy();

  const response = await page.request.get(new URL(mapUrl!, page.url()).href);
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    sources: [expect.stringMatching(/\/src\/style\.css$/)],
  });
});
