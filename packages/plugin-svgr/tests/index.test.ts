import { createRsbuild } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { matchRules } from '@scripts/test-helper';
import { type PluginSvgrOptions, pluginSvgr } from '../src';

describe('svgr', () => {
  const cases: Array<{ name: string; pluginConfig: PluginSvgrOptions }> = [
    {
      name: 'exportType named / mixedImport true',
      pluginConfig: {
        svgrOptions: {
          exportType: 'named',
        },
        mixedImport: true,
      },
    },
    {
      name: 'exportType named / mixedImport false',
      pluginConfig: {
        svgrOptions: {
          exportType: 'named',
        },
        mixedImport: false,
      },
    },
    {
      name: 'exportType default / mixedImport false',
      pluginConfig: {
        svgrOptions: {
          exportType: 'default',
        },
        mixedImport: false,
      },
    },
    {
      name: 'exportType default / mixedImport true',
      pluginConfig: {
        svgrOptions: {
          exportType: 'default',
        },
        mixedImport: true,
      },
    },
    {
      name: 'configure SVGR options',
      pluginConfig: {
        svgrOptions: {
          svgoConfig: {
            datauri: 'base64',
          },
        },
      },
    },
  ];

  it.each(cases)('$name', async (item) => {
    const rsbuild = await createRsbuild({
      cwd: import.meta.dirname,
      config: {
        mode: 'development',
        plugins: [pluginSvgr(item.pluginConfig), pluginReact()],
      },
    });

    const config = await rsbuild.initConfigs();
    expect(matchRules(config[0], 'a.svg')[0]).toMatchSnapshot();
  });

  it('should merge repeated SVGO plugins in order', async () => {
    let svgrOptions: PluginSvgrOptions['svgrOptions'];
    const rsbuild = await createRsbuild({
      cwd: import.meta.dirname,
      config: {
        plugins: [
          pluginSvgr({
            svgrOptions: {
              svgoConfig: {
                plugins: [
                  'prefixIds',
                  { name: 'prefixIds', params: { prefix: 'icon' } },
                  { name: 'prefixIds', params: { delim: '__' } },
                  'prefixIds',
                ],
              },
            },
          }),
        ],
        tools: {
          bundlerChain(chain, { CHAIN_ID }) {
            svgrOptions = chain.module
              .rule(CHAIN_ID.RULE.SVG)
              .oneOf(CHAIN_ID.ONE_OF.SVG_REACT)
              .use(CHAIN_ID.USE.SVGR)
              .get('options') as PluginSvgrOptions['svgrOptions'];
          },
        },
      },
    });
    await rsbuild.initConfigs();

    expect(svgrOptions?.svgoConfig?.plugins).toEqual([
      {
        name: 'preset-default',
        params: { overrides: { removeViewBox: false } },
      },
      { name: 'prefixIds', params: { prefix: 'icon', delim: '__' } },
    ]);
  });

  it('should enable loader cache only on SVGR loaders when `cache` is true', async () => {
    const rsbuild = await createRsbuild({
      cwd: import.meta.dirname,
      config: {
        mode: 'development',
        plugins: [
          pluginSvgr({
            cache: true,
            mixedImport: true,
          }),
          pluginReact(),
        ],
      },
    });

    const config = await rsbuild.initConfigs();
    const svgRule = matchRules(config[0], 'a.svg')[0] as {
      oneOf: Array<{
        use?: Array<{ loader: string; cache?: boolean }>;
      }>;
    };

    const usesWithLoaders = svgRule.oneOf.flatMap((rule) => rule.use ?? []);
    const svgrUses = usesWithLoaders.filter((use) =>
      use.loader.endsWith('loader.mjs'),
    );
    const assetUses = usesWithLoaders.filter((use) =>
      use.loader.endsWith('assetLoader.mjs'),
    );
    const swcUses = usesWithLoaders.filter(
      (use) => use.loader === 'builtin:swc-loader',
    );

    expect(svgrUses).toHaveLength(2);
    for (const use of svgrUses) {
      expect(use.cache).toBe(true);
    }

    expect(assetUses).toHaveLength(1);
    expect(assetUses[0].cache).toBeUndefined();

    expect(swcUses).toHaveLength(2);
    for (const use of swcUses) {
      expect(use.cache).toBeUndefined();
    }
  });
});
