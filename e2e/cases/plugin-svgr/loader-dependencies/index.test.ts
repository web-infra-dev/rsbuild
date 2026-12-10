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

test('should invalidate module cache when SVG changes under `mixedImport`', async ({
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
    const config: RsbuildConfig = {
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
      output: {
        filenameHash: false,
        dataUriLimit: {
          svg: 0,
        },
      },
      performance: {
        buildCache: {
          cacheDirectory,
        },
      },
    };

    const firstBuild = await build({ config });
    const firstBundle = await firstBuild.getIndexBundle();
    expect(firstBundle).toContain('circle-shape');
    expect(firstBundle).toContain('static/svg/icon.svg');

    await editFile(
      path.join(tempSrc, 'icon.svg'),
      () =>
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect data-shape="rect-shape" width="12" height="12" /></svg>\n',
    );

    const secondBuild = await build({ config });
    const secondBundle = await secondBuild.getIndexBundle();
    expect(secondBundle).toContain('rect-shape');
    expect(secondBundle).not.toContain('circle-shape');
    expect(secondBundle).toContain('static/svg/icon.svg');
  } finally {
    await fse.remove(tempSrc);
    await fse.remove(cacheDirectory);
  }
});
