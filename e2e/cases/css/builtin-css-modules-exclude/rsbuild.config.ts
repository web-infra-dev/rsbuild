import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  css: {
    modules: {
      exclude: [/\.global\./],
      localIdentName: 'local-[local]',
    },
  },
});
