import { defineConfig } from '@rsbuild/core';
import { pluginLess } from '@rsbuild/plugin-less';
import { pluginSass } from '@rsbuild/plugin-sass';
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss';

export default defineConfig({
  plugins: [pluginLess(), pluginSass(), pluginTailwindcss()],
  source: {
    entry: { index: ['./src/style.less', './src/style.scss'] },
  },
});
