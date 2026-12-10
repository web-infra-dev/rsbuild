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

  it.each<{
    name: string;
    pluginOptions: PluginSvgrOptions;
    expectedCache: boolean;
  }>([
    {
      name: 'default options',
      pluginOptions: { mixedImport: true },
      expectedCache: false,
    },
    {
      name: 'cache: true',
      pluginOptions: { mixedImport: true, cache: true },
      expectedCache: true,
    },
    {
      name: 'cache: false',
      pluginOptions: { mixedImport: true, cache: false },
      expectedCache: false,
    },
  ])(
    'should configure SVGR loader cache for $name',
    async ({ pluginOptions, expectedCache }) => {
      const rsbuild = await createRsbuild({
        cwd: import.meta.dirname,
        config: {
          plugins: [pluginReact(), pluginSvgr(pluginOptions)],
          tools: {
            bundlerChain(chain, { CHAIN_ID }) {
              for (const oneOfId of [
                CHAIN_ID.ONE_OF.SVG_REACT,
                CHAIN_ID.ONE_OF.SVG,
              ]) {
                const svgrLoader = chain.module
                  .rule(CHAIN_ID.RULE.SVG)
                  .oneOfs.get(oneOfId)
                  .uses.get(CHAIN_ID.USE.SVGR);
                expect(svgrLoader.get('cache') ?? false).toBe(expectedCache);
              }
            },
          },
        },
      });

      const isLoaderUse = (
        use: unknown,
      ): use is { loader: string; cache?: boolean } =>
        typeof use === 'object' &&
        use !== null &&
        'loader' in use &&
        typeof use.loader === 'string';

      const [bundlerConfig] = await rsbuild.initConfigs();
      const matchedRules = matchRules(bundlerConfig, 'icon.svg');
      const uses = matchedRules
        .flatMap((rule): unknown[] =>
          rule &&
          typeof rule === 'object' &&
          'oneOf' in rule &&
          Array.isArray(rule.oneOf)
            ? rule.oneOf
            : [],
        )
        .flatMap((oneOfRule): unknown[] =>
          oneOfRule &&
          typeof oneOfRule === 'object' &&
          'use' in oneOfRule &&
          Array.isArray(oneOfRule.use)
            ? oneOfRule.use
            : [],
        )
        .filter(isLoaderUse);

      const svgrUses = uses.filter(
        (use) =>
          use.loader.endsWith('loader.mjs') &&
          !use.loader.endsWith('assetLoader.mjs'),
      );
      expect(svgrUses).toHaveLength(2);
      for (const use of svgrUses) {
        expect(Object.hasOwn(use, 'cache')).toBe(expectedCache);
        expect(use.cache).toBe(expectedCache ? true : undefined);
      }

      const assetUses = uses.filter((use) =>
        use.loader.endsWith('assetLoader.mjs'),
      );
      expect(assetUses).toHaveLength(1);
      for (const use of assetUses) {
        expect(Object.hasOwn(use, 'cache')).toBe(false);
        expect(use.cache).toBeUndefined();
      }

      const swcUses = uses.filter((use) => use.loader === 'builtin:swc-loader');
      expect(swcUses).toHaveLength(2);
      for (const use of swcUses) {
        expect(Object.hasOwn(use, 'cache')).toBe(false);
        expect(use.cache).toBeUndefined();
      }
    },
  );
});
