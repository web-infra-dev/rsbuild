import { expect, test } from '@e2e/helper';
import { findFiles } from '@rstackjs/test-utils';

test('should skip dependencies of non-emitted stylesheets imported from JavaScript', async ({
  build,
}) => {
  const rsbuild = await build();
  expect(findFiles(rsbuild.getDistFiles(), '.css')).toHaveLength(0);
});
