import path from 'node:path';
import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';
import fse from 'fs-extra';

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
      'web|LoaderRunner'
    ],
  ).toEqual({
    hits: 0,
    misses: 2,
    reused: 0,
    stores: 2,
  });

  const builtinCssConfig = {
    css: true,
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
  };

  // Switch to built-in CSS so the module cache misses and Rspack exercises less-loader cache directly
  const secondBuild = await build({
    config: builtinCssConfig,
  });
  expect(getFileContent(secondBuild.getDistFiles(), '.css')).toEqual(
    'body{background-color:red;font-size:16px}',
  );
  expect(
    secondBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
      'web|LoaderRunner'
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
    config: builtinCssConfig,
  });
  expect(getFileContent(thirdBuild.getDistFiles(), '.css')).toEqual(
    'body{background-color:green;font-size:16px}',
  );
  expect(
    thirdBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
      'web|LoaderRunner'
    ],
  ).toEqual({
    hits: 1,
    misses: 0,
    reused: 0,
    stores: 1,
  });
});
