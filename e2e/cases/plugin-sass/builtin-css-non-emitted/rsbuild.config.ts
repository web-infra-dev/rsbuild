import { defineConfig } from '@rsbuild/core';
import { pluginSass } from '@rsbuild/plugin-sass';

export default defineConfig({
  css: true,
  plugins: [pluginSass()],
  output: { target: 'node' },
});
