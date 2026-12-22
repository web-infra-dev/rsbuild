import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

test('should compile nested npm import correctly', async ({
  build,
  copyNodeModules,
}) => {
  await copyNodeModules();

  const rsbuild = await build();

  const files = rsbuild.getDistFiles();
  const cssContent = getFileContent(files, '.css');

  expect(cssContent).toEqual(
    '#b:hover{color:#ff0}#c{color:green}#a{font-size:10px}html{font-size:18px}',
  );
});

test('should apply Lightning CSS to nested npm imports with built-in CSS', async ({
  build,
  copyNodeModules,
}) => {
  await copyNodeModules();
  const rsbuild = await build({
    config: {
      css: true,
      output: { minify: false },
      tools: {
        lightningcssLoader: {
          pseudoClasses: { hover: 'hover' },
        },
      },
    },
  });

  await rsbuild.expectWarning("with a request starts with '~' is deprecated");
  const css = getFileContent(rsbuild.getDistFiles(), '.css');
  expect(css).toContain('#b.hover');
  expect(css).toContain('#c');
});
