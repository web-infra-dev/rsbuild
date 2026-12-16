import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { replaceFileContent } from '@scripts/config/prebundle';
import type { Config } from 'prebundle';

export default {
  prettier: true,
  externals: {
    '@rspack/core': '@rspack/core',
    typescript: 'typescript',
  },
  dependencies: [
    {
      name: 'html-rspack-plugin',
      afterBundle(task) {
        replaceFileContent(join(task.distPath, 'index.d.ts'), (content) =>
          content.replace(
            'export { HtmlRspackPlugin as default };',
            'export = HtmlRspackPlugin;',
          ),
        );
      },
    },
    {
      name: '@rstackjs/load-config',
      dtsOnly: true,
    },
    {
      name: 'chokidar',
      dtsOnly: true,
    },
    {
      name: 'ws',
      dtsOnly: true,
      copyDts: true,
      beforeBundle(task) {
        // ws declarations are provided by @types/ws.
        task.depPath = dirname(
          fileURLToPath(import.meta.resolve('@types/ws/package.json')),
        );
      },
      afterBundle(task) {
        // The emitted package.json takes its version from @types/ws, not from
        // the ws runtime bundled in dist. Drop it so security scanners do not
        // report this types-only folder as a vulnerable copy of ws.
        replaceFileContent(join(task.distPath, 'package.json'), (content) => {
          const pkg = JSON.parse(content);
          delete pkg.version;
          return JSON.stringify(pkg);
        });
      },
    },
    {
      name: 'cors',
      dtsOnly: true,
      afterBundle(task) {
        replaceFileContent(join(task.distPath, 'index.d.ts'), (content) =>
          content.replace('export { e as default };', 'export = e;'),
        );
      },
    },
    {
      name: 'connect-next',
      dtsOnly: true,
    },
    {
      name: 'rspack-manifest-plugin',
      dtsOnly: true,
    },
    {
      name: 'rslog',
      dtsOnly: true,
    },
    {
      name: 'rspack-chain',
      copyDts: true,
      dtsOnly: true,
    },
    {
      name: 'http-proxy-middleware',
      dtsOnly: true,
    },
    {
      name: 'style-loader',
      ignoreDts: true,
      afterBundle: (task) => {
        fs.cpSync(
          join(task.depPath, 'dist/runtime'),
          join(task.distPath, 'runtime'),
          {
            recursive: true,
          },
        );
      },
    },
    {
      name: 'postcss',
      copyDts: true,
      minify: true,
      afterBundle(task) {
        // source-map-js type does not exist, use a stub instead
        replaceFileContent(join(task.distPath, 'lib/postcss.d.ts'), (content) =>
          content.replace("from 'source-map-js'", 'from "./source-map-js"'),
        );
        replaceFileContent(
          join(task.distPath, 'lib/previous-map.d.ts'),
          (content) =>
            content.replace("from 'source-map-js'", 'from "./source-map-js"'),
        );
        fs.writeFileSync(
          join(task.distPath, 'lib/source-map-js.d.ts'),
          `
export type RawSourceMap = unknown;
export type SourceMapConsumer = unknown;
export type SourceMapGenerator = unknown;
`,
        );
      },
    },
    {
      name: 'css-loader',
      ignoreDts: true,
      minify: true,
      externals: {
        postcss: '../postcss/index.js',
      },
    },
    {
      name: 'postcss-loader',
      externals: {
        jiti: '../jiti',
        postcss: '../postcss/index.js',
      },
      ignoreDts: true,
    },
  ],
} satisfies Config;
