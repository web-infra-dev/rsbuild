import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  css: true,
  source: {
    entry: { index: './src/builtin.js' },
  },
});
