import { expect, test } from '@e2e/helper';

test('should compile built-in CSS when Tailwind is registered before Sass', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();

  const body = page.locator('body');
  await expect(body).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(body).toHaveCSS('text-decoration-line', 'underline');
});
