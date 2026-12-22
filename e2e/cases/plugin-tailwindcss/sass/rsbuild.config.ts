import { defineConfig } from '@rsbuild/core';
import { pluginSass } from '@rsbuild/plugin-sass';
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss';

export default defineConfig({
  css: true,
  plugins: [pluginTailwindcss(), pluginSass()],
  source: {
    entry: { index: ['./src/tailwind.css', './src/style.scss'] },
  },
});
