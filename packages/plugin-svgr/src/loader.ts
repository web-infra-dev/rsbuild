/**
 * Copyright (c) 2017, Smooth Code
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 * modified from https://github.com/gregberge/svgr/blob/7595d378b73d4826a4cead165b3f32386b07315b/packages/webpack/src/index.ts
 */

import { normalize, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { Rspack } from '@rsbuild/core';
import type { Config, Plugin } from '@svgr/core';

/** Share the pending import while allowing a failed import to be retried. */
const cachedImport = <T>(importer: () => Promise<T>): (() => Promise<T>) => {
  let promise: Promise<T> | undefined;

  return () =>
    (promise ??= importer().catch((error: unknown) => {
      promise = undefined;
      throw error;
    }));
};

// With parallel compilation enabled, Rspack imports this loader on the main
// thread to check for a pitch function. Defer loading SVGR and its plugins
// until a worker actually transforms an SVG.
const getSvgr = cachedImport(() =>
  Promise.all([
    import('@svgr/core'),
    import('@svgr/plugin-jsx'),
    import('@svgr/plugin-svgo'),
  ]),
);

const svgrLoader: Rspack.LoaderDefinition<Config> = async function (contents) {
  this?.cacheable();

  const options = this.getOptions();

  const previousExport = (() => {
    if (contents.startsWith('export ')) return contents;
    const exportMatches = contents.match(/^module.exports\s*=\s*(.*)/);
    return exportMatches ? `export default ${exportMatches[1]}` : null;
  })();

  if (previousExport) {
    const fs: NonNullable<Rspack.Compiler['inputFileSystem']> = this.fs;
    this.addDependency(this.resourcePath);
    contents = String(await promisify(fs.readFile).call(fs, this.resourcePath));
  }

  const filePath = normalize(this.resourcePath);
  const [
    { transform, resolveConfigFile },
    { default: jsx },
    { default: svgo },
  ] = await getSvgr();

  if (options.runtimeConfig !== false) {
    // Only register resolved config files as build dependencies.
    // `@svgr/core` keeps a process-wide cosmiconfig explorer with in-memory
    // search/load caches (including rejected ENOENT promises), so registering
    // missing config files via `addMissingDependency` would not recover on
    // rebuild within the same process without a restart.
    const configFile = options.configFile
      ? resolve(options.configFile)
      : await resolveConfigFile(filePath);
    if (configFile) {
      this.addBuildDependency(configFile);
    }
  }

  return transform(contents, options, {
    caller: {
      name: '@rsbuild/plugin-svgr',
      previousExport,
      defaultPlugins: [svgo, jsx] as unknown as Plugin[],
    },
    filePath,
  });
};

export default svgrLoader;
