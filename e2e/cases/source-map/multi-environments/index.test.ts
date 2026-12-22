import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  expect,
  getGeneratedPosition,
  mapSourceMapPositions,
  test,
} from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

test('should generate source map for multiple environments', async ({
  build,
}) => {
  const rsbuild = await build();
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  const sourceContent = readFileSync(
    join(import.meta.dirname, './src/index.js'),
    'utf-8',
  );

  const file = 'static/js/index.js';
  for (const [distDir, source] of [
    ['dist', '../../../src/index.js'],
    ['dist/nested/web2', '../../../../../src/index.js'],
  ]) {
    const outputCode = getFileContent(files, `${distDir}/${file}`);
    const sourceMap = getFileContent(files, `${distDir}/${file}.map`);
    expect(JSON.parse(sourceMap)).toMatchObject({
      version: 3,
      file,
      sources: [source],
      sourcesContent: [sourceContent],
    });

    const positions = await mapSourceMapPositions(sourceMap, [
      getGeneratedPosition(outputCode, 'console'),
      getGeneratedPosition(outputCode, /['"]hello['"]/),
    ]);
    expect(positions).toEqual([
      { source, line: 1, column: 0, name: 'console' },
      { source, line: 1, column: sourceContent.indexOf("'hello'"), name: null },
    ]);
  }
});
