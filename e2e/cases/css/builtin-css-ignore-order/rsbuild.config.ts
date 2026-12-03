import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  css: true,
  source: {
    entry: {
      entry1: './src/entry1.js',
      entry2: './src/entry2.js',
    },
  },
  splitChunks: {
    minSize: 0,
    cacheGroups: {
      shared: {
        test: /\.css$/,
        name: 'shared',
        enforce: true,
      },
    },
  },
});
