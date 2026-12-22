import { execFileSync } from 'node:child_process';
import { expect, test } from '@e2e/helper';
import { findFile, findFiles } from '@rstackjs/test-utils';

test('should skip dependencies of non-emitted Less stylesheets imported from JavaScript', async ({
  build,
}) => {
  const rsbuild = await build();
  const files = rsbuild.getDistFiles();
  expect(findFiles(files, '.css')).toHaveLength(0);

  const entry = findFile(files, 'index.js');
  const output = JSON.parse(
    execFileSync(process.execPath, [entry], { encoding: 'utf8' }),
  ) as { styles: Record<string, string>; button: string };
  expect(output.styles).toEqual({});
  expect(output.button).toMatch(/^button-/);
});
