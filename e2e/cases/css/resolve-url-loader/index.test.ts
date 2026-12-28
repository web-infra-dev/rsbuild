import {
  expect,
  getGeneratedPosition,
  mapSourceMapPositions,
  test,
} from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

test('should resolve relative asset correctly in SCSS file', async ({
  build,
}) => {
  const rsbuild = await build();
  const files = rsbuild.getDistFiles();

  const content = getFileContent(files, '.css');

  expect(content).toContain('background-image:url(/static/image/icon');
});

test('should preserve imported Sass sources when rewriting URLs', async ({
  devOnly,
}) => {
  const rsbuild = await devOnly({
    config: {
      output: { sourceMap: { css: true } },
    },
  });
  const files = rsbuild.getDistFiles({ sourceMaps: true });
  const [position] = await mapSourceMapPositions(
    getFileContent(files, '.css.map'),
    [getGeneratedPosition(getFileContent(files, '.css'), '.bar')],
  );
  expect(position.source).toMatch(/common[/\\]b\.scss$/);
  expect(position.line).toBe(1);
});
