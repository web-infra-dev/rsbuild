import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  dev: {
    writeToDisk: true,
  },
  environments: {
    web: {
      source: {
        entry: { index: './src/client.js' },
      },
    },
    node: {
      output: {
        target: 'node',
        distPath:
          process.env.NODE_ENV === 'production' ? 'dist-build' : 'dist-dev',
      },
    },
  },
});
