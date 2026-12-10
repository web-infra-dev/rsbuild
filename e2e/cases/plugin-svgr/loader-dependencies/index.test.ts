import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@e2e/helper';
import type { RsbuildConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginSvgr } from '@rsbuild/plugin-svgr';
import { getFileContent, readDirContents } from '@rstackjs/test-utils';
import fse from 'fs-extra';

test('should invalidate persistent cache when `svgr.config.cjs` transitive dependency changes', async ({
  execCliSync,
}) => {
  const tempDir = path.resolve(import.meta.dirname, './test-temp-svgr-config');
  const cacheDirectory = path.resolve(
    import.meta.dirname,
    './node_modules/.cache/svgr-config',
  );
  await fse.remove(tempDir);
  await fse.remove(cacheDirectory);

  try {
    const tempSrcDir = path.join(tempDir, 'src');
    await fse.ensureDir(tempSrcDir);

    fs.writeFileSync(
      path.join(tempDir, 'rsbuild.config.mjs'),
      `import { pluginReact } from '@rsbuild/plugin-react';
import { pluginSvgr } from '@rsbuild/plugin-svgr';

export default {
  plugins: [pluginReact(), pluginSvgr()],
  performance: {
    buildCache: {
      cacheDirectory: ${JSON.stringify(cacheDirectory)},
    },
  },
};
`,
    );

    fs.writeFileSync(
      path.join(tempSrcDir, 'icon.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z" /></svg>\n',
    );
    fs.writeFileSync(
      path.join(tempSrcDir, 'index.js'),
      "import Icon from './icon.svg?react';\n\nconsole.log(Icon);\n",
    );
    fs.writeFileSync(
      path.join(tempDir, 'helper.cjs'),
      "module.exports = '1em';\n",
    );
    fs.writeFileSync(
      path.join(tempDir, 'svgr.config.cjs'),
      "module.exports = { icon: require('./helper.cjs') };\n",
    );

    execCliSync('build', { cwd: tempDir });
    const firstFiles = await readDirContents(path.join(tempDir, 'dist'));
    const firstBundle = getFileContent(firstFiles, 'index.js');
    expect(firstBundle).toContain('1em');

    fs.writeFileSync(
      path.join(tempDir, 'helper.cjs'),
      "module.exports = '2em';\n",
    );

    execCliSync('build', { cwd: tempDir });
    const secondFiles = await readDirContents(path.join(tempDir, 'dist'));
    const secondBundle = getFileContent(secondFiles, 'index.js');
    expect(secondBundle).toContain('2em');
    expect(secondBundle).not.toContain('1em');
  } finally {
    await fse.remove(tempDir);
    await fse.remove(cacheDirectory);
  }
});

test('should invalidate persistent cache when explicit `svgrOptions.configFile` changes', async ({
  execCliSync,
}) => {
  const tempDir = path.resolve(import.meta.dirname, './test-temp-config-file');
  const cacheDirectory = path.resolve(
    import.meta.dirname,
    './node_modules/.cache/config-file',
  );
  await fse.remove(tempDir);
  await fse.remove(cacheDirectory);

  try {
    const tempSrcDir = path.join(tempDir, 'src');
    await fse.ensureDir(tempSrcDir);

    fs.writeFileSync(
      path.join(tempDir, 'rsbuild.config.mjs'),
      `import { pluginReact } from '@rsbuild/plugin-react';
import { pluginSvgr } from '@rsbuild/plugin-svgr';

export default {
  plugins: [
    pluginReact(),
    pluginSvgr({
      svgrOptions: {
        configFile: './custom.config.json',
      },
    }),
  ],
  performance: {
    buildCache: {
      cacheDirectory: ${JSON.stringify(cacheDirectory)},
    },
  },
};
`,
    );

    fs.writeFileSync(
      path.join(tempSrcDir, 'icon.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z" /></svg>\n',
    );
    fs.writeFileSync(
      path.join(tempSrcDir, 'index.js'),
      "import Icon from './icon.svg?react';\n\nconsole.log(Icon);\n",
    );
    fs.writeFileSync(
      path.join(tempDir, 'custom.config.json'),
      JSON.stringify({ icon: '1em' }),
    );

    execCliSync('build', { cwd: tempDir });
    const firstFiles = await readDirContents(path.join(tempDir, 'dist'));
    const firstBundle = getFileContent(firstFiles, 'index.js');
    expect(firstBundle).toContain('1em');

    fs.writeFileSync(
      path.join(tempDir, 'custom.config.json'),
      JSON.stringify({ icon: '2em' }),
    );

    execCliSync('build', { cwd: tempDir });
    const secondFiles = await readDirContents(path.join(tempDir, 'dist'));
    const secondBundle = getFileContent(secondFiles, 'index.js');
    expect(secondBundle).toContain('2em');
    expect(secondBundle).not.toContain('1em');
  } finally {
    await fse.remove(tempDir);
    await fse.remove(cacheDirectory);
  }
});

test('should not register SVGR config file as build dependency when `runtimeConfig` is false', async ({
  build,
}) => {
  const tempDir = path.resolve(
    import.meta.dirname,
    './test-temp-no-runtime-config',
  );
  await fse.remove(tempDir);

  try {
    const tempSrcDir = path.join(tempDir, 'src');
    await fse.ensureDir(tempSrcDir);

    fs.writeFileSync(
      path.join(tempSrcDir, 'icon.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z" /></svg>\n',
    );
    fs.writeFileSync(
      path.join(tempSrcDir, 'index.js'),
      "import Icon from './icon.svg?react';\n\nconsole.log(Icon);\n",
    );
    const configPath = path.join(tempDir, 'svgr.config.cjs');
    fs.writeFileSync(configPath, "module.exports = { icon: '1em' };\n");

    const result = await build({
      cwd: tempDir,
      config: {
        plugins: [
          pluginReact(),
          pluginSvgr({
            svgrOptions: {
              runtimeConfig: false,
            },
          }),
        ],
      },
    });

    const bundle = await result.getIndexBundle();
    expect(bundle).not.toContain('1em');

    const stats =
      result.stats && 'compilation' in result.stats ? result.stats : undefined;
    const buildDependencies = Array.from(
      stats?.compilation.buildDependencies ?? [],
    );
    expect(buildDependencies).not.toContain(fs.realpathSync(configPath));
    expect(buildDependencies).not.toContain(configPath);
  } finally {
    await fse.remove(tempDir);
  }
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
