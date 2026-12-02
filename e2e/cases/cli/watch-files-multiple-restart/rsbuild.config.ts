import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  performance: { buildCache: process.env.RSBUILD_E2E_CACHE === 'on' },
  dev: {
    watchFiles: [
      {
        paths: './test-temp-default.txt',
        type: 'restart',
      },
      {
        paths: './test-temp-custom.txt',
        type: 'restart',
        options: {
          cwd: '.',
        },
      },
    ],
  },
});
