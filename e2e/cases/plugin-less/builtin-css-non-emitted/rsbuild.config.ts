import { defineConfig } from '@rsbuild/core';
import { pluginLess } from '@rsbuild/plugin-less';

export default defineConfig({
  css: true,
  plugins: [pluginLess()],
  output: { target: 'node' },
});
