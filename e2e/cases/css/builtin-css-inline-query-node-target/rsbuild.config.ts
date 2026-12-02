import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  css: true,
  environments: {
    web: {
      output: { overrideBrowserslist: ['Safari 6'] },
    },
    node: {
      source: {
        entry: { index: './src/style.js' },
      },
      output: { target: 'node', distPath: 'dist-node' },
    },
  },
});
