import { createRsbuild } from '@rsbuild/core';
import { matchRules } from '@scripts/test-helper';
import { NodePackageImporter } from 'sass-embedded';
import { pluginSass } from '../src';

describe('plugin-sass', () => {
  it('should add sass-loader', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [pluginSass()],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.scss')).toMatchSnapshot();
  });

  it('should use the built-in CSS rules for Sass when css is enabled', async () => {
    const rsbuild = await createRsbuild({
      config: {
        css: true,
        plugins: [pluginSass()],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.scss')).toMatchSnapshot();
  });

  it('should skip dependencies of non-emitted Sass stylesheets with built-in CSS on Node', async () => {
    const rsbuild = await createRsbuild({
      config: {
        css: true,
        output: { target: 'node' },
        plugins: [pluginSass()],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.scss')).toMatchSnapshot();
  });

  it('should add sass-loader and css-loader when injectStyles', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [pluginSass()],
        output: {
          injectStyles: true,
        },
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.scss')).toMatchSnapshot();
  });

  it('should add sass-loader with excludes', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginSass({
            sassLoaderOptions(_config, { addExcludes }) {
              addExcludes(/node_modules/);
            },
          }),
        ],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.scss')).toMatchSnapshot();
  });

  it('should allow to use legacy API and mute deprecation warnings', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginSass({
            sassLoaderOptions: {
              api: 'legacy',
            },
          }),
        ],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.scss')).toMatchSnapshot();
  });

  it('should preserve importer instances in sassOptions', async () => {
    const importer = new NodePackageImporter();
    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginSass({
            sassLoaderOptions: {
              sassOptions: {
                importers: [importer],
              },
            },
          }),
        ],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    const [rule] = matchRules(rspackConfigs[0], 'a.scss') as {
      oneOf: {
        use?: {
          loader: string;
          options: { sassOptions: { importers: unknown[] } };
        }[];
      }[];
    }[];
    const importers = rule.oneOf
      .flatMap(({ use = [] }) => use)
      .filter(({ loader }) => loader.includes('sass-loader'))
      .map(({ options }) => options.sassOptions.importers[0]);

    expect(importers.length).toBeGreaterThan(0);
    expect(importers.every((item) => item === importer)).toBe(true);
  });

  it('should allow to add multiple sass rules', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginSass({
            include: [/a\.scss/, /b\.scss/],
          }),
          pluginSass({
            include: /b\.scss/,
          }),
        ],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.scss').length).toBe(1);
    expect(matchRules(rspackConfigs[0], 'b.scss').length).toBe(2);
  });
});
