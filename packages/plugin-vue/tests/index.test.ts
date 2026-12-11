import { createRsbuild } from '@rsbuild/core';
import { matchPlugin, matchRules } from '@scripts/test-helper';
import { VueLoaderPlugin } from 'rspack-vue-loader';
import { pluginVue } from '../src';

describe('plugin-vue', () => {
  it('should add vue-loader and VueLoaderPlugin correctly', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [pluginVue()],
      },
    });
    const config = await rsbuild.initConfigs();

    expect(matchRules(config[0], 'a.vue')[0]).toMatchSnapshot();
    expect(matchPlugin(config[0], 'VueLoaderPlugin')).toMatchSnapshot();
    expect(config[0].resolve).toMatchSnapshot();
  });

  it('should omit the raw match path only in the environment using vue-loader', async () => {
    class CustomVueLoaderPlugin extends VueLoaderPlugin {}
    const rawPath = '[resource-path].rsbuild-raw';
    const rawRule = { resourceQuery: /raw/, type: 'asset/source' };
    const branches = [{ ...rawRule, as: rawPath }];
    const sharedRule = {
      test: /\.widget$/,
      get oneOf() {
        return branches;
      },
    };
    const rsbuild = await createRsbuild({
      config: {
        environments: { vue: {}, other: {} },
        tools: {
          rspack(_config, { addRules, appendPlugins, environment }) {
            addRules(sharedRule);
            if (environment.name === 'vue') {
              appendPlugins(new CustomVueLoaderPlugin());
            }
          },
        },
      },
    });
    const [vue, other] = await rsbuild.initConfigs();

    expect(matchRules(vue, 'a.widget')[0]).toHaveProperty('oneOf.0', rawRule);
    expect(matchRules(other, 'a.widget')[0]).toHaveProperty(
      'oneOf.0.as',
      rawPath,
    );
    expect(sharedRule.oneOf[0].as).toBe(rawPath);
  });

  it('should skip disabled Vue and router chunk groups', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [pluginVue({ splitChunks: { vue: false, router: false } })],
      },
    });
    const [config] = await rsbuild.initConfigs();
    const splitChunks = config.optimization?.splitChunks;

    expect(splitChunks).toEqual(expect.any(Object));
    expect(splitChunks).not.toHaveProperty('cacheGroups.vue');
    expect(splitChunks).not.toHaveProperty('cacheGroups.router');
  });

  it('should allow to configure vueLoader options', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginVue({
            vueLoaderOptions: {
              hotReload: false,
            },
          }),
        ],
      },
    });
    const config = await rsbuild.initConfigs();
    expect(matchRules(config[0], 'a.vue')[0]).toMatchSnapshot();
  });

  it('should define feature flags correctly', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [pluginVue()],
      },
    });
    const config = await rsbuild.initConfigs();
    expect(matchPlugin(config[0], 'DefinePlugin')).toMatchSnapshot();
  });

  it('should allow to custom test condition', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginVue({
            test: /\.(vue|md)$/,
          }),
        ],
      },
    });
    const config = await rsbuild.initConfigs();
    expect(matchRules(config[0], 'a.md')[0]).toMatchSnapshot();
  });
});
