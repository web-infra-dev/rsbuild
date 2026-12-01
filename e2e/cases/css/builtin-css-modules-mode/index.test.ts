import { expect, test } from '@e2e/helper';

test('should keep classes global and export explicitly local classes', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();

  const body = page.locator('body');
  await expect(body).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(body).toHaveCSS('background-color', 'rgb(0, 0, 255)');
});
