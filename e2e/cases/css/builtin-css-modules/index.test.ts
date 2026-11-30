import { expect, test } from '@e2e/helper';

test('should scope .module.css and .modules.css and keep ordinary CSS global', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();

  await expect(page.getByText('Global')).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(page.getByText('Singular')).toHaveCSS('color', 'rgb(0, 128, 0)');
  await expect(page.getByText('Plural')).toHaveCSS('color', 'rgb(0, 0, 255)');
});
