import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@e2e/helper';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginSvgr } from '@rsbuild/plugin-svgr';
import { getFileContent, readDirContents } from '@rstackjs/test-utils';
import fse from 'fs-extra';

test('should compile SVG React components with `cache` option', async ({
  page,
  build,
  buildPreview,
}) => {
  const cacheDirectory = path.resolve(
    import.meta.dirname,
    './node_modules/.cache/basic',
  );
  await fse.remove(cacheDirectory);

  try {
    const config = {
      plugins: [
        pluginReact(),
        pluginSvgr({
          cache: true,
        }),
      ],
      performance: {
        buildCache: {
          cacheDirectory,
        },
      },
    };

    // Cold build to populate loader cache
    await build({ config });

    // Warm build reusing loader cache
    await buildPreview({ config });

    await expect(
      page.evaluate(`document.getElementById('component').tagName === 'svg'`),
    ).resolves.toBeTruthy();
  } finally {
    await fse.remove(cacheDirectory);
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
    const config = {
      source: {
        entry: {
          index: path.join(tempSrc, 'mixed.js'),
        },
      },
      plugins: [
        pluginReact(),
        pluginSvgr({
          cache: true,
          mixedImport: true,
        }),
      ],
      output: {
        filenameHash: false,
        dataUriLimit: 0,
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

    // `assetLoader` emits the same URL string without a hash, so SVGR must invalidate via `this.resourcePath`
    await editFile(
      path.join(tempSrc, 'icon.svg'),
      () =>
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect data-shape="rect-shape" width="12" height="12" /></svg>\n',
    );

    const secondBuild = await build({ config });
    const secondBundle = await secondBuild.getIndexBundle();
    expect(secondBundle).toContain('rect-shape');
    expect(secondBundle).not.toContain('circle-shape');
  } finally {
    await fse.remove(tempSrc);
    await fse.remove(cacheDirectory);
  }
});

test('should invalidate SVGR loader cache when `svgr.config.cjs` changes across builds', async ({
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
  plugins: [
    pluginReact(),
    pluginSvgr({
      cache: true,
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
      path.join(tempDir, 'svgr.config.cjs'),
      "module.exports = { icon: '1em' };\n",
    );

    execCliSync('build', { cwd: tempDir });
    const firstFiles = await readDirContents(path.join(tempDir, 'dist'));
    const firstBundle = getFileContent(firstFiles, 'index.js');
    expect(firstBundle).toContain('1em');

    fs.writeFileSync(
      path.join(tempDir, 'svgr.config.cjs'),
      "module.exports = { icon: '2em' };\n",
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
