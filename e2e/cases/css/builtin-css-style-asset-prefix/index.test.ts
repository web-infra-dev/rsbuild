import { expect, gotoPage, test } from '@e2e/helper';

test('should load an image in injected CSS from the runtime public path', async ({
  build,
  page,
}) => {
  const rsbuild = await build({ runServer: true });
  const imageResponse = page.waitForResponse((response) =>
    response.url().endsWith('/image.png'),
  );
  await gotoPage(page, rsbuild, 'pages/index');

  const response = await imageResponse;
  expect(new URL(response.url()).pathname).toBe('/static/image/image.png');
  expect(response.ok()).toBe(true);
});
