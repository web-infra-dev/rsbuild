import { expect, test } from '@e2e/helper';

test('should share CSS custom properties between modules and JavaScript', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();
  await expect(page.getByText('Label')).toHaveCSS('color', 'rgb(255, 0, 0)');

  await page.evaluate(() => {
    document.body.style.setProperty('--accent', 'blue');
  });
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(0, 0, 255)');
});
