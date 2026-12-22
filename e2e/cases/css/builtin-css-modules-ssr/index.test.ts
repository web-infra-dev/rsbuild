import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

test('should apply the web stylesheet to server-rendered CSS Module classes', async ({
  page,
  runBoth,
}) => {
  await runBoth(async ({ mode, result }) => {
    const entry = `./dist-${mode}/index.js`;
    const { render } = (await import(entry)) as { render: () => string };
    await page.setContent(render());
    await page.addStyleTag({
      content: getFileContent(result.getDistFiles(), '.css'),
    });

    await expect(page.getByRole('heading')).toHaveCSS(
      'color',
      'rgb(255, 0, 0)',
    );
  });
});
