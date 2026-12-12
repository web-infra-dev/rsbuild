import { expect, test } from '@e2e/helper';
import { findFiles } from '@rstackjs/test-utils';

test('should treat .module.css as ordinary CSS when css.modules is false', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();

  await expect(page.getByText('Button')).toHaveCSS('color', 'rgb(255, 0, 0)');

  const { styleExports, inlineText } = await page.evaluate<{
    styleExports: Record<string, string>;
    inlineText: string;
  }>('({ styleExports: window.styleExports, inlineText: window.inlineText })');

  expect(styleExports).toEqual({});
  expect(inlineText).toContain('.button{');
});

test('should skip non-emitted .module.css dependencies on node when css.modules is false', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      output: { target: 'node' },
      source: {
        entry: { index: './src/nodeEntry.js' },
      },
    },
  });

  expect(findFiles(rsbuild.getDistFiles(), '.css')).toHaveLength(0);
});
