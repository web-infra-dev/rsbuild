import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  css: true,
  tools: {
    postcss(_, { addPlugins }) {
      addPlugins({
        postcssPlugin: 'change-text-color',
        Declaration: {
          color(decl: { value: string }) {
            decl.value = 'blue';
          },
        },
      });
    },
  },
});
