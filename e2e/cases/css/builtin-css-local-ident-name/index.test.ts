import { expect, test } from '@e2e/helper';

test('should apply css.modules.localIdentName to the class export and stylesheet', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();

  const body = page.locator('body');
  await expect(body).toHaveClass('app-title');
  await expect(body).toHaveCSS('color', 'rgb(255, 0, 0)');
});
