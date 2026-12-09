import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

test('should run Tailwind after Less and Sass loaders regardless of plugin order', async ({
  build,
}) => {
  const rsbuild = await build();

  const indexCss = getFileContent(rsbuild.getDistFiles(), 'index.css');
  expect(indexCss).toContain(
    '.less-box{color:red;text-decoration-line:underline}',
  );
  expect(indexCss).toContain('.sass-box{color:#00f;font-style:italic}');
});
