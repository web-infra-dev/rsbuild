import { expect, test } from '@e2e/helper';

test('should preserve per-file CSS Modules scoping in inline CSS', async ({
  page,
  runBothServe,
}) => {
  await runBothServe(async ({ mode }) => {
    const { pageText, buttonText } = await page.evaluate<{
      pageText: string;
      buttonText: string;
    }>('window.inlineStyles');

    for (const text of [pageText, buttonText]) {
      expect(text).toMatch(/padding:\s*4px/);
      expect(text).not.toMatch(/\.button\s*\{/);
      expect(text).toMatch(/\.label\s*\{/);
    }
    expect(pageText).toContain(mode === 'dev' ? '.page {' : '.page{color:red}');

    const body = page.locator('body');
    await expect(body).not.toHaveCSS('color', 'rgb(255, 0, 0)');
    await page.addStyleTag({ content: pageText });
    await expect(body).toHaveCSS('color', 'rgb(255, 0, 0)');
  });
});
