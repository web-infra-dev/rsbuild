import { join } from 'node:path';
import { replaceFileContent } from '@scripts/config/prebundle';
import type { Config } from 'prebundle';

export default {
  prettier: true,
  dependencies: [
    {
      name: 'sass-loader',
      externals: {
        sass: 'sass',
        webpack: 'webpack',
      },
      // fix Options type
      afterBundle: (task) => {
        replaceFileContent(
          join(task.distPath, 'index.d.ts'),
          (content) =>
            `${content.replace(
              /export { loader as default };/,
              'export { loader as default, LoaderOptions };',
            )}`,
        );
      },
    },
    {
      name: 'resolve-url-loader',
      ignoreDts: true,
      externals: {
        postcss: 'postcss',
        'loader-utils': 'loader-utils',
      },
    },
  ],
} satisfies Config;
