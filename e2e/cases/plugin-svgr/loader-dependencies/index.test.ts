import path from 'node:path';
import { type BuildResult, expect, test } from '@e2e/helper';
import type { RsbuildConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginSvgr } from '@rsbuild/plugin-svgr';
import fse from 'fs-extra';

const svgrConfigPath = path.join(import.meta.dirname, 'svgr.config.cjs');
const customConfigPath = path.join(import.meta.dirname, 'custom.config.json');

const getBuildDependencies = (stats: BuildResult['stats']) => {
  const compilation =
    stats && 'compilation' in stats ? stats.compilation : undefined;
  return Array.from(compilation?.buildDependencies ?? []);
};

test('should register discovered SVGR config file as build dependency', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      plugins: [pluginReact(), pluginSvgr()],
      performance: { buildCache: false },
    },
  });

  const bundle = await rsbuild.getIndexBundle();
  expect(bundle).toContain('1em');
  expect(getBuildDependencies(rsbuild.stats)).toContain(svgrConfigPath);
});

test('should register explicit `svgrOptions.configFile` as build dependency', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      plugins: [
        pluginReact(),
        pluginSvgr({
          svgrOptions: {
            configFile: customConfigPath,
          },
        }),
      ],
      performance: { buildCache: false },
    },
  });

  const bundle = await rsbuild.getIndexBundle();
  expect(bundle).toContain('2em');

  const buildDependencies = getBuildDependencies(rsbuild.stats);
  expect(buildDependencies).toContain(customConfigPath);
  expect(buildDependencies).not.toContain(svgrConfigPath);
});

test('should not register SVGR config file as build dependency when `runtimeConfig` is false', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      plugins: [
        pluginReact(),
        pluginSvgr({
          svgrOptions: {
            runtimeConfig: false,
          },
        }),
      ],
      performance: { buildCache: false },
    },
  });

  const bundle = await rsbuild.getIndexBundle();
  expect(bundle).not.toContain('1em');
  expect(getBuildDependencies(rsbuild.stats)).not.toContain(svgrConfigPath);
});

test('should invalidate SVGR loader cache when SVG changes under `mixedImport`', async ({
  build,
  copySrcDir,
  editFile,
}) => {
  const cacheDirectory = path.resolve(
    import.meta.dirname,
    './node_modules/.cache/mixed-import',
  );
  await fse.remove(cacheDirectory);
  const tempSrc = await copySrcDir();

  try {
    const baseConfig: RsbuildConfig = {
      plugins: [
        pluginReact(),
        pluginSvgr({
          mixedImport: true,
        }),
      ],
      source: {
        entry: {
          index: path.join(tempSrc, 'mixed.js'),
        },
      },
      performance: {
        buildCache: {
          cacheDirectory,
        },
      },
      tools: {
        bundlerChain(chain, { CHAIN_ID }) {
          const svgRule = chain.module
            .rule(CHAIN_ID.RULE.SVG)
            .oneOf(CHAIN_ID.ONE_OF.SVG);
          svgRule.use(CHAIN_ID.USE.SVGR).set('cache', true);
          // Stub the upstream URL loader without `this.emitFile` so Rspack keeps loader cache enabled
          svgRule
            .use(CHAIN_ID.USE.URL)
            .loader(path.join(import.meta.dirname, 'staticUrlLoader.cjs'))
            .options({});
        },
      },
    };

    const firstBuild = await build({ config: baseConfig });
    const firstBundle = await firstBuild.getIndexBundle();
    expect(firstBundle).toContain('circle-shape');
    expect(firstBundle).toContain('/static/svg/icon.svg');
    expect(
      firstBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
        'web|loader'
      ],
    ).toEqual({
      hits: 0,
      misses: 1,
      reused: 0,
      stores: 1,
    });

    // `assetLoader` emits the same URL string without a hash, so SVGR must invalidate via `this.resourcePath`
    await editFile(
      path.join(tempSrc, 'icon.svg'),
      () =>
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect data-shape="rect-shape" width="12" height="12" /></svg>\n',
    );

    const secondBuild = await build({
      config: {
        ...baseConfig,
        tools: {
          ...baseConfig.tools,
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
    expect(secondBundle).toContain('rect-shape');
    expect(secondBundle).not.toContain('circle-shape');
    expect(
      secondBuild.stats?.toJson({ all: false, cacheInfo: true }).cacheInfo?.[
        'web|loader'
      ],
    ).toEqual({
      hits: 1,
      misses: 0,
      reused: 0,
      stores: 1,
    });
  } finally {
    await fse.remove(tempSrc);
    await fse.remove(cacheDirectory);
  }
});
