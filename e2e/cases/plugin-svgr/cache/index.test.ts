import path from 'node:path';
import { expect, test } from '@e2e/helper';
import type { RsbuildConfig, Rspack } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginSvgr } from '@rsbuild/plugin-svgr';
import fse from 'fs-extra';

const circleAssetPath = path.resolve(
  import.meta.dirname,
  '../../../assets/circle.svg',
);

test('should transform and render SVG React components when `cache` is enabled', async ({
  page,
  runBothServe,
}) => {
  await runBothServe(
    async () => {
      for (const id of ['icon-a', 'icon-b']) {
        await expect(page.locator(`#${id}`)).toHaveJSProperty('tagName', 'svg');
      }
    },
    {
      config: {
        plugins: [
          pluginReact(),
          pluginSvgr({
            cache: true,
            svgrOptions: {
              exportType: 'default',
            },
          }),
        ],
      },
    },
  );
});

test('should reuse and invalidate SVGR loader cache by file and version', async ({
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

  const createConfig = (
    cache: Rspack.RuleSetLoaderCache,
    swcIdent: string,
  ): RsbuildConfig => ({
    plugins: [
      pluginReact(),
      pluginSvgr({
        cache,
        svgrOptions: {
          exportType: 'default',
        },
      }),
    ],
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
    tools: {
      bundlerChain(chain, { CHAIN_ID }) {
        const svgRule = chain.module.rule(CHAIN_ID.RULE.SVG);
        for (const oneOfId of [
          CHAIN_ID.ONE_OF.SVG,
          CHAIN_ID.ONE_OF.SVG_REACT,
        ]) {
          svgRule.oneOf(oneOfId).use(CHAIN_ID.USE.SWC).ident(swcIdent);
        }
      },
    },
  });

  try {
    const firstBuild = await build({
      config: createConfig({ version: 'v1' }, 'swc-v1'),
    });
    expect(await firstBuild.getIndexBundle()).toContain('fill:"red"');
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

    await editFile(path.join(tempSrc, 'circle.svg'), (code) =>
      code.replace('red', 'blue'),
    );

    // Change the downstream SWC loader ident so Rspack misses module cache
    // and exercises SVGR loader cache directly.
    const secondBuild = await build({
      config: createConfig({ version: 'v1' }, 'swc-v2'),
    });
    const secondBundle = await secondBuild.getIndexBundle();
    expect(secondBundle).toContain('fill:"#00f"');
    expect(secondBundle).not.toContain('fill:"red"');
    expect(
      secondBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
        'web|LoaderRunner'
      ],
    ).toEqual({
      hits: 1,
      misses: 1,
      reused: 1,
      stores: 1,
    });

    // Changing cache.version invalidates cached SVGR loader entries even when SVGs are unchanged.
    const thirdBuild = await build({
      config: createConfig({ version: 'v2' }, 'swc-v3'),
    });
    expect(
      thirdBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
        'web|LoaderRunner'
      ],
    ).toEqual({
      hits: 0,
      misses: 2,
      reused: 0,
      stores: 2,
    });
  } finally {
    await fse.remove(tempSrc);
    await fse.remove(cacheDirectory);
  }
});
