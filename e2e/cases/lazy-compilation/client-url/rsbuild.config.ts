import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  // Each test needs a fresh lazy compilation trigger request.
  performance: { buildCache: false },
});
