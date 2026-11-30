import { expect, test } from '@e2e/helper';

test('should expose CSS Modules class names as named exports', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 0, 0)');
});
