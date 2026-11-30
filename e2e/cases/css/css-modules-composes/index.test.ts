import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

test('should compile CSS Modules composes correctly', async ({ build }) => {
  const rsbuild = await build();
  const files = rsbuild.getDistFiles();
  const content = getFileContent(files, 'index.css');
  expect(content).toMatch(
    /.*\{color:#ff0;background:red\}.*\{background:#00f\}/,
  );
});

test('should compile CSS Modules composes with external correctly', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      source: {
        entry: {
          external: './src/external.js',
        },
      },
    },
  });
  const files = rsbuild.getDistFiles();
  const content = getFileContent(files, 'external.css');
  expect(content).toMatch(
    /.*\{color:#000;background:#0ff\}.*\{background:green\}/,
  );
});

test('should apply a class composed from another CSS Module with built-in CSS', async ({
  buildPreview,
  page,
}) => {
  await buildPreview({
    config: {
      css: true,
      source: {
        entry: { index: './src/external.js' },
      },
      tools: {
        postcss(_, { addPlugins }) {
          addPlugins({
            postcssPlugin: 'change-text-color',
            Declaration: {
              color(decl: { value: string }) {
                decl.value = 'red';
              },
            },
          });
        },
      },
    },
  });

  const body = page.locator('body');
  await expect(body).toHaveCSS('background-color', 'rgb(0, 128, 0)');
  await expect(body).toHaveCSS('color', 'rgb(255, 0, 0)');
});
