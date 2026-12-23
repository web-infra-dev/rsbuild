import { defineConfig, type RsbuildPlugin } from '@rsbuild/core';

export default defineConfig({
  // This also matches the rewritten path ending in .svg.text.
  source: { assetsInclude: /\.svg/ },
  plugins: [
    {
      name: 'transform-js',
      setup(api) {
        api.transform(
          { test: /value\.js$/ },
          () => "export default 'changed';",
        );
        api.transform({ resourceQuery: /^\?raw=1$/ }, ({ code }) => {
          return `${code}// by query`;
        });
      },
    } satisfies RsbuildPlugin,
  ],
});
