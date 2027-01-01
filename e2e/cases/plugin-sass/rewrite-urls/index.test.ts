import {
  expect,
  getGeneratedPosition,
  mapSourceMapPositions,
  test,
} from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

test('should resolve URLs relative to imported Sass files and preserve strings', async ({
  build,
}) => {
  const rsbuild = await build();
  const css = getFileContent(rsbuild.getDistFiles(), 'index.css');
  expect(css).toContain('/static/svg/icon.svg#arrow');
  expect(css).toContain('/static/svg/icon.svg#mask');
  expect(css).toContain('url(./literal.svg)');
});

test('should map Sass declarations with and without URL rewrites', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      css: true,
      output: {
        minify: false,
        sourceMap: { css: true },
      },
      tools: { lightningcssLoader: false },
    },
  });
  const files = rsbuild.getDistFiles({ sourceMaps: true });
  const css = getFileContent(files, 'index.css');
  const [button, text] = await mapSourceMapPositions(
    getFileContent(files, 'index.css.map'),
    [getGeneratedPosition(css, 'color:'), getGeneratedPosition(css, '.text')],
  );
  expect(button.source).toMatch(/components[\\/]_button\.scss$/);
  expect(button.line).toBe(5);
  expect(text.source).toMatch(/components[\\/]_text\.scss$/);
});
