import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  css: true,
  environments: {
    web: {
      source: { entry: { index: './src/client.js' } },
    },
    node: {
      dev: { writeToDisk: true },
      output: {
        target: 'node',
        distPath:
          process.env.NODE_ENV === 'production' ? 'dist-build' : 'dist-dev',
      },
    },
  },
});
