import { expect, test } from '@e2e/helper';

test('should compile Sass stylesheets, CSS Modules and inline styles with built-in CSS', async ({
  page,
  runBothServe,
}) => {
  await runBothServe(async () => {
    const title = page.getByRole('heading', { name: 'Sass' });

    await expect(page.locator('body')).toHaveCSS('padding-top', '8px');
    await expect(title).toHaveCSS('color', 'rgb(0, 0, 255)');

    await page.addStyleTag({
      content: await page.evaluate<string>('window.inlineStyle'),
    });
    await expect(title).toHaveCSS('color', 'rgb(255, 0, 0)');
  });
});
