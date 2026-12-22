import { expect, gotoPage, test } from '@e2e/helper';

test('should support custom dist paths for different file types', async ({
  build,
}) => {
  const rsbuild = await build();

  const files = rsbuild.getDistFiles();
  const filenames = Object.keys(files);

  // JS
  expect(
    filenames.some((filename) =>
      filename.includes('dist/custom/my-js/index.js'),
    ),
  ).toBeTruthy();
  expect(
    filenames.some((filename) =>
      filename.includes('dist/custom/my-async-js/foo.js'),
    ),
  ).toBeTruthy();

  // CSS
  expect(
    filenames.some((filename) =>
      filename.includes('dist/custom/my-css/index.css'),
    ),
  ).toBeTruthy();
  expect(
    filenames.some((filename) =>
      filename.includes('dist/custom/my-async-css/foo.css'),
    ),
  ).toBeTruthy();

  // HTML
  expect(
    filenames.some((filename) =>
      filename.includes('dist/custom/my-html/index.html'),
    ),
  ).toBeTruthy();

  // Image
  expect(
    filenames.some((filename) =>
      filename.includes('dist/custom/my-image/icon.png'),
    ),
  ).toBeTruthy();
});

test('should load built-in CSS from the configured entry and async paths', async ({
  build,
  page,
}) => {
  const rsbuild = await build({
    runServer: true,
    config: {
      css: true,
      output: { assetPrefix: '/assets/' },
    },
  });

  await gotoPage(page, rsbuild, 'my-html/index');
  const body = page.locator('body');
  const stylesheets = page.locator('link[rel="stylesheet"]');
  await expect(stylesheets).toHaveAttribute('href', '/assets/my-css/index.css');
  await expect(body).toHaveCSS('color', 'rgb(0, 0, 255)');

  await page.locator('html').click();
  await expect(body).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(stylesheets.last()).toHaveAttribute(
    'href',
    '/assets/my-async-css/foo.css',
  );
});
