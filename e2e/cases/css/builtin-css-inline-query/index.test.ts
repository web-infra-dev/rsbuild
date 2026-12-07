import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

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

test.for([true, false])(
  'should respect CSS minification for nested @imports in ?inline (minify: %s)',
  async (minify, { page, buildPreview }) => {
    const rsbuild = await buildPreview({
      config: {
        source: {
          entry: { linked: './src/page.css', index: './src/index.js' },
        },
        output: {
          minify: {
            css: minify,
            // Keep the extracted copy readable even when the inline copy is minified.
            cssOptions: { exclude: /\.css$/ },
          },
        },
      },
    });
    const css = await page.evaluate<string>('window.inlineStyles.pageText');

    expect(css).toContain(minify ? '.page{' : '.page {');
    expect(css).toContain(minify ? 'padding:4px' : 'padding: 4px');
    expect(css).toContain(minify ? '.label{' : '.label {');

    await page.addStyleTag({ content: css });
    const body = page.locator('body');
    await body.evaluate((el) => el.classList.add('label'));
    await expect(body).toHaveCSS('font-weight', '700');

    const linked = getFileContent(rsbuild.getDistFiles(), /\.css$/);
    expect(linked).toContain('.label {');
  },
);
