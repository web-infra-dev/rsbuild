import path from 'node:path';
import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';
import fse from 'fs-extra';

test('should compile less with `cache` option', async ({
  page,
  runBothServe,
}) => {
  await runBothServe(async ({ mode, result }) => {
    const body = page.locator('body');
    await expect(body).toHaveCSS('background-color', 'rgb(255, 0, 0)');
    await expect(body).toHaveCSS('font-size', '16px');

    if (mode === 'build') {
      const files = result.getDistFiles();
      const cssContent = getFileContent(files, '.css');
      expect(cssContent).toEqual('body{background-color:red;font-size:16px}');
    }
  });
});

test('should reuse less-loader cache and invalidate on dependency change', async ({
  build,
  copySrcDir,
  editFile,
}) => {
  const cacheDirectory = path.resolve(
    import.meta.dirname,
    './node_modules/.cache/test-less-loader-cache',
  );
  await fse.remove(cacheDirectory);

  const tempSrc = await copySrcDir();
  const entryIndex = path.join(tempSrc, 'index.js');

  const firstBuild = await build({
    config: {
      source: {
        entry: {
          index: entryIndex,
        },
      },
      performance: {
        buildCache: {
          cacheDirectory,
        },
      },
    },
  });
  expect(getFileContent(firstBuild.getDistFiles(), '.css')).toEqual(
    'body{background-color:red;font-size:16px}',
  );
  expect(
    firstBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
      'web|loader'
    ],
  ).toEqual({
    hits: 0,
    misses: 2,
    reused: 0,
    stores: 2,
  });

  const loaderCacheOnlyConfig = {
    source: {
      entry: {
        index: entryIndex,
      },
    },
    tools: {
      rspack: {
        experiments: {
          newCache: {
            module: false,
            loader: true,
          },
        },
      },
    },
    performance: {
      buildCache: {
        cacheDirectory,
      },
    },
  };

  // Disable module cache in subsequent builds so Rspack exercises less-loader cache directly
  const secondBuild = await build({
    config: loaderCacheOnlyConfig,
  });
  expect(getFileContent(secondBuild.getDistFiles(), '.css')).toEqual(
    'body{background-color:red;font-size:16px}',
  );
  expect(
    secondBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
      'web|loader'
    ],
  ).toEqual({
    hits: 2,
    misses: 0,
    reused: 2,
    stores: 0,
  });

  await editFile(path.join(tempSrc, 'vars.less'), (code) =>
    code.replace('red', 'green'),
  );

  const thirdBuild = await build({
    config: loaderCacheOnlyConfig,
  });
  expect(getFileContent(thirdBuild.getDistFiles(), '.css')).toEqual(
    'body{background-color:green;font-size:16px}',
  );
  expect(
    thirdBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
      'web|loader'
    ],
  ).toEqual({
    hits: 2,
    misses: 0,
    reused: 1,
    stores: 1,
  });
});
