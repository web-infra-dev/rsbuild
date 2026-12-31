import { esmConfig, esmLibConfig } from '@scripts/config/lib';
import { baseConfig } from '@scripts/config/test';
import { define } from 'rstack';

define.lib({
  exports: esmConfig.exports,
  lib: [
    esmLibConfig,
    {
      source: {
        entry: {
          resolveUrlLoader: './src/resolveUrlLoader.ts',
        },
      },
      output: {
        filename: {
          js: '[name].mjs',
        },
      },
    },
  ],
  output: {
    externals: /[\\/]compiled[\\/]/,
  },
});

define.test(baseConfig);
