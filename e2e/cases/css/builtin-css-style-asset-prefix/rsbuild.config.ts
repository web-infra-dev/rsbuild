import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  css: { exportType: 'style' },
  source: {
    entry: { index: './src/index.css' },
  },
  output: {
    assetPrefix: 'auto',
    distPath: { html: 'pages' },
    filenameHash: false,
  },
});
