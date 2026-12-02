import { expect, test } from '@e2e/helper';
import { findFiles } from '@rstackjs/test-utils';

test('should link the entry stylesheet with exportType set to link', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();

  await expect(page.locator('link[rel="stylesheet"]')).toHaveAttribute(
    'href',
    /\.css$/,
  );
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 0, 0)');
});

test('should inject the entry stylesheet with exportType set to style', async ({
  buildPreview,
  page,
}) => {
  const rsbuild = await buildPreview({
    config: {
      css: { exportType: 'style' },
    },
  });

  expect(findFiles(rsbuild.getDistFiles(), '.css')).toHaveLength(0);
  await expect(page.locator('head style')).toContainText('body{color:red}');
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 0, 0)');
});

test('should keep injected styles unminified when CSS minification is disabled', async ({
  buildPreview,
  page,
}) => {
  await buildPreview({
    config: {
      css: { exportType: 'style' },
      // This build uses the same fixture with a different minification setting.
      performance: { buildCache: false },
      output: { minify: { css: false } },
    },
  });

  await expect(page.locator('head style')).toContainText('color: red;');
});
