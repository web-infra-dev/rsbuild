import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

const minifiedStyle = '.foo{-webkit-transition:all .5s;transition:all .5s}';

test('should transform inlined CSS via lightningcss if target is node in dev', async ({
  devOnly,
}) => {
  await devOnly();

  const entry = './dist-dev/index.js';
  const { style } = (await import(entry)) as { style: string };
  expect(style).toContain(`.foo {
  -webkit-transition: all .5s;
  transition: all .5s;
}`);
});

test('should transform inlined CSS via lightningcss if target is node in build', async ({
  build,
}) => {
  await build();

  const entry = './dist-build/index.js';
  const { style } = (await import(entry)) as { style: string };
  expect(style).toContain(minifiedStyle);
});

test('should use web CSS targets for inline and extracted styles on Node', async ({
  buildPreview,
  page,
}) => {
  const rsbuild = await buildPreview({
    config: {
      css: true,
      environments: {
        node: {
          output: { distPath: 'dist-builtin', emitCss: true },
        },
      },
    },
  });

  const clientStyle = await page.locator('body').textContent();
  const entry = './dist-builtin/index.js';
  const { style } = (await import(entry)) as { style: string };
  expect(clientStyle).toBe(minifiedStyle);
  expect(style).toBe(clientStyle);

  const nodeCss = getFileContent(
    rsbuild.getDistFiles(),
    /\/dist-builtin\/.*\.css$/,
  );
  expect(nodeCss).toContain('  -webkit-transition: all .5s;');
});
