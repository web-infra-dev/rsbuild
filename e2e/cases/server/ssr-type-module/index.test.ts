import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

test('support SSR load esm with type module', async ({ page, devOnly }) => {
  const rsbuild = await devOnly();

  // Check the server-rendered markup before React hydrates it.
  await page.route('**/*.js*', (route) => route.abort());
  await page.goto(`http://localhost:${rsbuild.port}`);
  await expect(
    page.getByRole('heading', { name: 'Rsbuild with React' }),
  ).toHaveCSS('text-align', 'center');
});

test('should style server-rendered CSS Module classes in production', async ({
  build,
  page,
}) => {
  const rsbuild = await build();
  const entry = './dist/index.js';
  const { render } = (await import(entry)) as { render: () => string };

  await page.setContent(render());
  await page.addStyleTag({
    content: getFileContent(rsbuild.getDistFiles(), '.css'),
  });
  await expect(page.getByRole('heading')).toHaveCSS('text-align', 'center');
});
