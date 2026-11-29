import { expect, test } from '@e2e/helper';

test.for([{}, { exportType: 'link' }] as const)(
  'should link the entry stylesheet with css=%j',
  async (css, { buildPreview, page }) => {
    await buildPreview({ config: { css } });

    await expect(page.locator('link[rel="stylesheet"]')).toHaveAttribute(
      'href',
      /\.css$/,
    );
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 0, 0)');
  },
);
