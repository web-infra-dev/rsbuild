import { readFileSync } from 'node:fs';
import path, { join } from 'node:path';
import { type Build, expect, mapSourceMapPositions, test } from '@e2e/helper';
import { findFile, findFiles, getFileContent } from '@rstackjs/test-utils';
import type { Rspack } from '@rsbuild/core';

const cwd = import.meta.dirname;

async function testSourceMapType(
  devtool: Rspack.Configuration['devtool'],
  build: Build,
) {
  const rsbuild = await build({
    config: {
      output: {
        sourceMap: {
          js: devtool,
        },
        legalComments: 'none',
        filenameHash: false,
      },
    },
  });

  const files = rsbuild.getDistFiles({ sourceMaps: true });

  const indexSourceCode = readFileSync(
    path.join(import.meta.dirname, 'src/index.js'),
    'utf-8',
  );
  const appSourceCode = readFileSync(
    path.join(import.meta.dirname, 'src/App.jsx'),
    'utf-8',
  );
  const outputCode = getFileContent(files, 'index.js');
  const sourceMap = getFileContent(files, 'index.js.map');

  const AppContentIndex = outputCode.indexOf('Hello Rsbuild!');
  const indexContentIndex = outputCode.indexOf('window.test');

  const positions = await mapSourceMapPositions(sourceMap, [
    {
      line: 1,
      column: AppContentIndex,
    },
    {
      line: 1,
      column: indexContentIndex,
    },
  ]);

  expect(positions).toEqual([
    {
      source: '../../../src/App.jsx',
      line: 2,
      column: appSourceCode.split('\n')[1].indexOf('Hello Rsbuild!'),
      name: null,
    },
    {
      source: '../../../src/index.js',
      line: 7,
      column: indexSourceCode.split('\n')[6].indexOf('window'),
      name: 'window',
    },
  ]);
}

const productionDevtools: Rspack.Configuration['devtool'][] = [
  'source-map',
  'nosources-source-map',
  'hidden-nosources-source-map',
  'hidden-source-map',
];

for (const devtool of productionDevtools) {
  test(`should generate correct "${devtool}" source map in build`, async ({
    build,
  }) => {
    await testSourceMapType(devtool, build);
  });
}

test('should not generate source map by default in build', async ({
  build,
}) => {
  const rsbuild = await build();

  const files = rsbuild.getDistFiles({ sourceMaps: true });

  const jsMapPaths = findFiles(files, '.js.map');
  const cssMapFiles = findFiles(files, '.css.map');
  expect(jsMapPaths.length).toEqual(0);
  expect(cssMapFiles.length).toEqual(0);
});

test('should generate source map if `output.sourceMap` is true', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      // TODO: Re-enable build cache when enabling CSS source maps invalidates cached modules.
      performance: { buildCache: false },
      output: {
        sourceMap: true,
      },
    },
  });

  const files = rsbuild.getDistFiles({ sourceMaps: true });

  const jsMapPaths = findFiles(files, '.js.map');
  const cssMapFiles = findFiles(files, '.css.map');
  expect(jsMapPaths.length).toBeGreaterThan(0);
  expect(cssMapFiles.length).toBeGreaterThan(0);
});

test('should not generate source map if `output.sourceMap` is false', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      output: {
        sourceMap: false,
      },
    },
  });

  const files = rsbuild.getDistFiles({ sourceMaps: true });

  const jsMapPaths = findFiles(files, '.js.map');
  const cssMapFiles = findFiles(files, '.css.map');
  expect(jsMapPaths.length).toEqual(0);
  expect(cssMapFiles.length).toEqual(0);
});

test('should generate source map correctly in dev', async ({ dev }) => {
  const rsbuild = await dev();
  const files = rsbuild.getDistFiles({ sourceMaps: true });

  const jsMap = JSON.parse(
    getFileContent(files, '.js.map'),
  ) as Rspack.RawSourceMap;
  expect(jsMap.sources.length).toBeGreaterThan(1);
  expect(jsMap.file).toEqual('static/js/index.js');
  expect(jsMap.sourcesContent).toContain(
    readFileSync(join(cwd, 'src/App.jsx'), 'utf-8'),
  );
  expect(jsMap.sourcesContent).toContain(
    readFileSync(join(cwd, 'src/index.js'), 'utf-8'),
  );
  expect(jsMap.mappings).not.toBeUndefined();
});

test('should generate source maps only for CSS files', async ({ build }) => {
  const rsbuild = await build({
    config: {
      // TODO: Re-enable build cache when enabling CSS source maps invalidates cached modules.
      performance: { buildCache: false },
      output: {
        filenameHash: false,
        sourceMap: {
          js: false,
          css: true,
        },
      },
    },
  });

  const files = rsbuild.getDistFiles({ sourceMaps: true });

  const jsMapPaths = findFiles(files, '.js.map');
  const cssMapFiles = findFiles(files, '.css.map');
  expect(jsMapPaths.length).toEqual(0);
  expect(cssMapFiles.length).toBeGreaterThan(0);

  const cssSourceMap = findFile(files, 'index.css.map');
  const cssSourceContent = readFileSync(join(cwd, './src/index.css'), 'utf-8');

  expect(JSON.parse(files[cssSourceMap])).toEqual({
    file: 'static/css/index.css',
    mappings: 'AAAA',
    names: [],
    sources: ['../../../src/index.css'],
    sourcesContent: [cssSourceContent],
    version: 3,
  });
});

test('should generate only JavaScript source maps with built-in linked CSS', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      css: true,
      output: {
        filenameHash: false,
        sourceMap: { js: 'source-map', css: false },
      },
    },
  });

  const files = rsbuild.getDistFiles({ sourceMaps: true });
  const jsMap = JSON.parse(
    getFileContent(files, 'index.js.map'),
  ) as Rspack.RawSourceMap;
  expect(jsMap.sources).toContain('../../../src/index.js');
  expect(getFileContent(files, 'index.js')).toContain(
    'sourceMappingURL=index.js.map',
  );
  expect(findFiles(files, '.css.map')).toHaveLength(0);
  expect(getFileContent(files, 'index.css')).not.toContain('sourceMappingURL');
});
