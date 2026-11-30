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
  await expect(page.locator('head style')).toContainText('body');
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 0, 0)');
});

test('should export compiled CSS as text without applying it', async ({
  buildPreview,
  page,
}) => {
  const rsbuild = await buildPreview({
    config: {
      css: { exportType: 'text' },
      source: {
        entry: { index: './src/text.js' },
      },
    },
  });

  const body = page.locator('body');
  await expect(body).toHaveText(/body\s*\{\s*color:\s*red;?\s*\}/);
  await expect(body).not.toHaveCSS('color', 'rgb(255, 0, 0)');
  expect(findFiles(rsbuild.getDistFiles(), '.css')).toHaveLength(0);
});
