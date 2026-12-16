import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';

export default defineConfig({
  // Cached entries skip the lazy compilation request that exercises the port placeholder.
  performance: { buildCache: false },
  plugins: [pluginReact()],
  source: {
    entry: {
      page1: './src/page1/index.js',
      page2: './src/page2/index.js',
    },
  },
  dev: {
    lazyCompilation: {
      serverUrl: 'http://localhost:<port>',
    },
  },
});
