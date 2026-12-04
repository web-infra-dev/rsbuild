import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  expect,
  getGeneratedPosition,
  mapSourceMapPositions,
  test,
} from '@e2e/helper';
import { getFileContent, toPosixPath } from '@rstackjs/test-utils';

const sourcePath = path.join(import.meta.dirname, 'src/index.ts');

const expectSourceMap = async (
  files: Record<string, string>,
  source: string,
) => {
  const sourceCode = readFileSync(sourcePath, 'utf-8');
  const outputCode = getFileContent(files, 'index.js');
  const sourceMap = getFileContent(files, 'index.js.map');

  const positions = await mapSourceMapPositions(sourceMap, [
    getGeneratedPosition(outputCode, /['"]args['"]/),
    getGeneratedPosition(outputCode, /['"]hello['"]/),
  ]);

  const sourceLines = sourceCode.split('\n');
  expect(positions).toEqual([
    {
      source,
      line: 2,
      column: sourceLines[1].indexOf(`'args'`),
      name: null,
    },
    {
      source,
      line: 5,
      column: sourceLines[4].indexOf(`'hello'`),
      name: null,
    },
  ]);
};

test('should merge source map when plugin transforms code in build', async ({
  build,
}) => {
  const rsbuild = await build();
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  await expectSourceMap(files, '../../../src/index.ts');
});

test('should merge source map when plugin transforms code in dev', async ({
  devOnly,
}) => {
  const rsbuild = await devOnly({
    config: {
      performance: { buildCache: false },
      output: { sourceMap: { js: 'source-map' } },
    },
  });
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  await expectSourceMap(files, toPosixPath(sourcePath));
});
