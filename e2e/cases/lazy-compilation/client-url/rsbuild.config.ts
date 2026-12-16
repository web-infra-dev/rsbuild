import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  // Each URL assertion needs a fresh lazy compilation trigger request.
  performance: { buildCache: false },
});
