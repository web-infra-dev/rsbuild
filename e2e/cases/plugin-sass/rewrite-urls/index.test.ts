import { expect, test } from '@e2e/helper';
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
