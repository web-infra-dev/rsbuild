import { expect, test } from '@e2e/helper';
import { pluginLess } from '@rsbuild/plugin-less';
import { pluginSass } from '@rsbuild/plugin-sass';

test('should recognize .modules.* files as CSS Modules by default', async ({
  page,
  runBothServe,
}) => {
  await runBothServe(
    async () => {
      for (const [extension, color] of [
        ['css', 'rgb(255, 0, 0)'],
        ['scss', 'rgb(0, 0, 255)'],
        ['less', 'rgb(0, 128, 0)'],
      ]) {
        const element = page.locator(`#${extension}`);
        await expect(element).toHaveCSS('color', color);
      }
    },
    {
      config: {
        css: false,
        plugins: [pluginLess(), pluginSass()],
        source: {
          entry: { index: './src/index.js' },
        },
      },
    },
  );
});

test('should scope .module.css and .modules.css and keep ordinary CSS global', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();

  await expect(page.getByText('Global')).toHaveCSS('color', 'rgb(0, 0, 255)');
  await expect(page.getByText('Singular')).toHaveCSS('color', 'rgb(0, 128, 0)');
  await expect(page.getByText('Plural')).toHaveCSS('color', 'rgb(255, 0, 0)');
});
