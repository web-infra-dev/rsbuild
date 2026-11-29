import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  css: { exportType: 'link' },
  source: {
    entry: { index: './src/index.css' },
  },
});
