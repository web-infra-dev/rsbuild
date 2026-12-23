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
      },
    } satisfies RsbuildPlugin,
  ],
});
