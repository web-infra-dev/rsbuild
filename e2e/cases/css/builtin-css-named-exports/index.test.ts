import { expect, test } from '@e2e/helper';

test('should expose CSS Modules class names as named exports', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 0, 0)');
});

test('should reject a default CSS Modules import when namedExports is true', async ({
  build,
}) => {
  const rsbuild = await build({
    catchBuildError: true,
    config: {
      source: {
        entry: { index: './src/default-import.js' },
      },
    },
  });

  expect(rsbuild.buildError).toBeTruthy();
  await rsbuild.expectLog(
    "export 'default' (imported as 'styles') was not found in './style.module.css'",
  );
});
