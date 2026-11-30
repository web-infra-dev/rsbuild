import { expect, test } from '@e2e/helper';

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
