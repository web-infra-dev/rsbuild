import { expect, test } from '@e2e/helper';

test('should match a named container declared in another CSS Module', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();
  await expect(page.getByText('Label')).toHaveCSS('color', 'rgb(255, 0, 0)');
});
