import { createRsbuild, type Rspack } from '@rsbuild/core';
import { matchRules } from '@scripts/test-helper';
import { pluginLess } from '../src';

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

  it('should skip dependencies of non-emitted Less stylesheets with built-in CSS on Node', async () => {
    const rsbuild = await createRsbuild({
      config: {
        css: true,
        output: { target: 'node' },
        plugins: [pluginLess({ exclude: /vendor/ })],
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

  const lessLoaderOptions = { additionalData: (source: string) => source };
  it.each([
    ['a per-file callback', { lessLoaderOptions }, false],
    ['an explicit opt-in', { parallel: true, lessLoaderOptions }, true],
    ['an explicit opt-out', { parallel: false }, false],
  ] as const)(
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

  it.each([
    ['default options', {}, false],
    ['an explicit opt-in', { cache: true }, true],
    ['an explicit opt-out', { cache: false }, false],
  ] as const)(
    'should configure loader cache for %s',
    async (_name, options, expected) => {
      const rsbuild = await createRsbuild({
        config: {
          plugins: [pluginLess(options)],
          tools: {
            bundlerChain(chain, { CHAIN_ID }) {
              for (const oneOfId of [
                'less',
                'less-inline',
                'less-url',
              ] as const) {
                const loader = chain.module
                  .rule(CHAIN_ID.RULE.LESS)
                  .oneOfs.get(oneOfId)
                  .uses.get(CHAIN_ID.USE.LESS);
                expect(loader.get('cache') ?? false).toBe(expected);
              }
            },
          },
        },
      });

      const rspackConfigs = await rsbuild.initConfigs();
      const [lessRule] = matchRules(rspackConfigs[0], 'a.less');
      const oneOfRules =
        typeof lessRule === 'object' && lessRule !== null && lessRule.oneOf
          ? lessRule.oneOf
          : [];
      const lessLoaderUses = oneOfRules
        .flatMap((rule) =>
          typeof rule === 'object' && rule !== null && Array.isArray(rule.use)
            ? rule.use
            : [],
        )
        .filter(
          (use): use is Rspack.RuleSetLoaderWithOptions =>
            typeof use === 'object' &&
            use !== null &&
            'loader' in use &&
            typeof use.loader === 'string' &&
            use.loader.includes('less-loader'),
        );

      expect(lessLoaderUses).toHaveLength(3);
      for (const use of lessLoaderUses) {
        expect(use.cache ?? false).toBe(expected);
        expect(Object.hasOwn(use, 'cache')).toBe(expected);
      }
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
