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

test('should accept locally scoped selectors and ordinary CSS in pure mode', async ({
  build,
}) => {
  await build({
    config: {
      css: {
        modules: { mode: 'pure' },
      },
      source: {
        entry: { index: ['./src/pure.module.css', './src/page.css'] },
      },
    },
  });
});

test('should reject a global selector in a pure CSS Module', async ({
  build,
}) => {
  const rsbuild = await build({
    catchBuildError: true,
    config: {
      css: {
        modules: { mode: 'pure' },
      },
      source: {
        entry: { index: './src/invalid.module.css' },
      },
    },
  });

  expect(rsbuild.buildError).toBeTruthy();
  await rsbuild.expectLog('Selector is not pure');
});
