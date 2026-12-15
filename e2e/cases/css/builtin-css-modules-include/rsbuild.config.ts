import path from 'node:path';
import { defineConfig } from '@rsbuild/core';
import { pluginLess } from '@rsbuild/plugin-less';

export default defineConfig({
  plugins: [pluginLess()],
  css: {
    modules: {
      include: [
        path.join(import.meta.dirname, 'src/components') + path.sep,
        /\.scoped\.css$/,
        (file) => file.endsWith('.theme.less'),
      ],
      localIdentName: 'local-[local]',
    },
  },
});
