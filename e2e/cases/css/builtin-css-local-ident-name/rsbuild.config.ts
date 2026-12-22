import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  css: {
    modules: { localIdentName: 'app-[local]' },
  },
});
