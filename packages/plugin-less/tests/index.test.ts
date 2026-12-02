import { createRsbuild } from '@rsbuild/core';
import { matchRules } from '@scripts/test-helper';
import { type PluginLessOptions, pluginLess } from '../src';

describe('plugin-less', () => {
  it('should add less-loader', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [pluginLess()],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.less')).toMatchSnapshot();
  });

  it('should use the built-in CSS rules for Less when css is enabled', async () => {
    const rsbuild = await createRsbuild({
      config: {
        css: true,
        plugins: [pluginLess()],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.less')).toMatchSnapshot();
  });

  it('should add less-loader and css-loader when injectStyles', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [pluginLess()],
        output: {
          injectStyles: true,
        },
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.less')).toMatchSnapshot();
  });

  it('should add less-loader with tools.less', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginLess({
            lessLoaderOptions: {
              lessOptions: {
                javascriptEnabled: false,
              },
            },
          }),
        ],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.less')).toMatchSnapshot();
  });

  it('should add less-loader with excludes', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginLess({
            lessLoaderOptions(_config, { addExcludes }) {
              addExcludes(/node_modules/);
            },
          }),
        ],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.less')).toMatchSnapshot();
  });

  it('should allow to use Less plugins', async () => {
    class MockPlugin {
      options?: unknown;
      constructor(options?: unknown) {
        this.options = options;
      }
      install() {}
    }

    const mockPlugin = new MockPlugin({ foo: 'bar' });
    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginLess({
            lessLoaderOptions: {
              lessOptions: {
                plugins: [mockPlugin],
              },
            },
          }),
        ],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();

    expect(matchRules(rspackConfigs[0], 'a.less')).toMatchSnapshot();
  });

  it.each<[string, PluginLessOptions, boolean]>([
    [
      'common options',
      {
        lessLoaderOptions(options) {
          options.additionalData = '@spacing: 8px;';
          options.lessOptions = {
            globalVars: { primary: 'red' },
            modifyVars: { width: '12px' },
            paths: ['/styles'],
          };
        },
      },
      true,
    ],
    [
      'a per-file callback',
      { lessLoaderOptions: { additionalData: (source) => source } },
      false,
    ],
    ['an explicit opt-out', { parallel: false }, false],
    [
      'an explicit opt-in',
      {
        parallel: true,
        lessLoaderOptions: { additionalData: (source) => source },
      },
      true,
    ],
  ])(
    'should select parallel compilation for %s',
    async (_name, options, expected) => {
      const rsbuild = await createRsbuild({
        config: {
          plugins: [pluginLess(options)],
          tools: {
            bundlerChain(chain, { CHAIN_ID }) {
              const loader = chain.module
                .rule(CHAIN_ID.RULE.LESS)
                .oneOfs.get('less')
                .uses.get(CHAIN_ID.USE.LESS);
              expect(loader.get('parallel') ?? false).toBe(expected);
            },
          },
        },
      });
      await rsbuild.initConfigs();
    },
  );

  it('should allow to add multiple less rules', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginLess({
            include: [/a\.less/, /b\.less/],
          }),
          pluginLess({
            include: /b\.less/,
          }),
        ],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.less').length).toBe(1);
    expect(matchRules(rspackConfigs[0], 'b.less').length).toBe(2);
  });
});
