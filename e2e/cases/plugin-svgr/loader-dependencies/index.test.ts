import path from 'node:path';
import { type BuildResult, expect, test } from '@e2e/helper';
import type { RsbuildConfig, RsbuildPlugin } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginSvgr } from '@rsbuild/plugin-svgr';
import fse from 'fs-extra';

const customConfigPath = path.join(import.meta.dirname, 'custom.config.json');
const missingConfigPath = path.join(import.meta.dirname, 'missing.config.json');
const circleAssetPath = path.resolve(
  import.meta.dirname,
  '../../../assets/circle.svg',
);

const getBuildDependencies = (stats: BuildResult['stats']) => {
  const compilation =
    stats && 'compilation' in stats ? stats.compilation : undefined;
  return Array.from(compilation?.buildDependencies ?? []);
};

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
  expect(getBuildDependencies(rsbuild.stats)).toContain(customConfigPath);
});

test('should register missing explicit `svgrOptions.configFile` as missing dependency', async ({
  build,
}) => {
  let missingDependencies: string[] = [];

  const collectPlugin: RsbuildPlugin = {
    name: 'collect-missing-dependencies',
    setup(api) {
      api.onAfterBuild(({ stats }) => {
        const compilation =
          stats && 'compilation' in stats ? stats.compilation : undefined;
        missingDependencies = Array.from(
          compilation?.missingDependencies ?? [],
        );
      });
    },
  };

  const rsbuild = await build({
    catchBuildError: true,
    config: {
      plugins: [
        pluginReact(),
        pluginSvgr({
          svgrOptions: {
            configFile: missingConfigPath,
          },
        }),
        collectPlugin,
      ],
      performance: { buildCache: false },
    },
  });

  expect(rsbuild.buildError).toBeDefined();
  await rsbuild.expectWarning(
    `[rsbuild:svgr] SVGR config file "${missingConfigPath}" does not exist.`,
  );
  expect(missingDependencies).toContain(missingConfigPath);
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
  await fse.copy(circleAssetPath, path.join(tempSrc, 'circle.svg'));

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
    expect(firstBundle).toContain('red');
    expect(firstBundle).toContain('static/svg/circle.svg');

    await editFile(path.join(tempSrc, 'circle.svg'), (code) =>
      code.replace('red', 'blue'),
    );

    const secondBuild = await build({ config });
    const secondBundle = await secondBuild.getIndexBundle();
    expect(secondBundle).toContain('#00f');
    expect(secondBundle).not.toContain('red');
    expect(secondBundle).toContain('static/svg/circle.svg');
  } finally {
    await fse.remove(tempSrc);
    await fse.remove(cacheDirectory);
  }
});
