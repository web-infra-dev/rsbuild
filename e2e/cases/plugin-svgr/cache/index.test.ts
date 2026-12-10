import path from 'node:path';
import { expect, test } from '@e2e/helper';
import type { RsbuildConfig } from '@rsbuild/core';
import fse from 'fs-extra';

test('should transform and render SVG React components when `cache` is enabled', async ({
  page,
  runBothServe,
}) => {
  await runBothServe(async () => {
    for (const id of ['icon-a', 'icon-b']) {
      await expect(page.locator(`#${id}`)).toHaveJSProperty('tagName', 'svg');
    }
  });
});

test('should reuse and selectively invalidate SVGR loader cache when `cache` is enabled', async ({
  build,
  copySrcDir,
  editFile,
}) => {
  const cacheDirectory = path.resolve(
    import.meta.dirname,
    './node_modules/.cache/svgr-cache',
  );
  await fse.remove(cacheDirectory);
  const tempSrc = await copySrcDir();

  try {
    const baseConfig: RsbuildConfig = {
      source: {
        entry: {
          index: path.join(tempSrc, 'index.js'),
        },
      },
      performance: {
        buildCache: {
          cacheDirectory,
        },
      },
    };

    const firstBuild = await build({ config: baseConfig });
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

    // Disable module cache in subsequent builds so Rspack exercises SVGR loader cache directly
    const loaderOnlyCacheConfig: RsbuildConfig = {
      ...baseConfig,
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
    };

    const secondBuild = await build({ config: loaderOnlyCacheConfig });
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

    await editFile(
      path.join(tempSrc, 'a.svg'),
      () =>
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect data-shape="rect-a" width="12" height="12" /></svg>\n',
    );

    const thirdBuild = await build({ config: loaderOnlyCacheConfig });
    const thirdBundle = await thirdBuild.getIndexBundle();
    expect(thirdBundle).toContain('rect-a');
    expect(thirdBundle).toContain('circle-b');
    expect(thirdBundle).not.toContain('circle-a');
    expect(
      thirdBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
        'web|loader'
      ],
    ).toEqual({
      hits: 1,
      misses: 1,
      reused: 1,
      stores: 1,
    });
  } finally {
    await fse.remove(tempSrc);
    await fse.remove(cacheDirectory);
  }
});
