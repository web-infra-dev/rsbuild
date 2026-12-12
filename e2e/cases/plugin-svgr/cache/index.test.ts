import path from 'node:path';
import { expect, test } from '@e2e/helper';
import type { RsbuildConfig } from '@rsbuild/core';
import fse from 'fs-extra';

const circleAssetPath = path.resolve(
  import.meta.dirname,
  '../../../assets/circle.svg',
);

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
  await fse.copy(circleAssetPath, path.join(tempSrc, 'circle.svg'));
  await editFile(path.join(tempSrc, 'App.jsx'), (code) =>
    code.replace('@e2e/assets/circle.svg?react', './circle.svg?react'),
  );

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
    expect(await firstBuild.getIndexBundle()).toContain('fill:"red"');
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

    await editFile(path.join(tempSrc, 'circle.svg'), (code) =>
      code.replace('red', 'blue'),
    );

    // Disable module cache in the second build so Rspack exercises SVGR loader cache directly
    const secondBuild = await build({
      config: {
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
      },
    });
    const secondBundle = await secondBuild.getIndexBundle();
    expect(secondBundle).toContain('fill:"#00f"');
    expect(secondBundle).not.toContain('fill:"red"');
    expect(
      secondBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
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
