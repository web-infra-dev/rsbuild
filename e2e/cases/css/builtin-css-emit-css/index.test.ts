import { execFileSync } from 'node:child_process';
import { expect, test } from '@e2e/helper';
import { findFile, findFiles } from '@rstackjs/test-utils';

test('should skip dependencies of non-emitted stylesheets imported from JavaScript', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      source: {
        entry: { index: './src/nonEmitted.js' },
      },
      output: { target: 'node' },
    },
  });

  expect(findFiles(rsbuild.getDistFiles(), '.css')).toHaveLength(0);
});

test.for(['link', 'style'] as const)(
  'should preserve CSS exports without emitting styles in %s mode',
  async (exportType, { buildPreview, page }) => {
    const rsbuild = await buildPreview({
      config: {
        css: { exportType },
        output: { emitCss: false },
      },
    });

    const body = page.locator('body');
    await expect(body).toHaveClass(/^title-/);
    await expect(body).toContainText(/color:\s*red/);
    expect(findFiles(rsbuild.getDistFiles(), '.css')).toHaveLength(0);
    await expect(page.locator('style')).toHaveCount(0);
  },
);

test.for([
  { target: 'node', emitCss: undefined },
  { target: 'node', emitCss: true },
  { target: 'web-worker', emitCss: true },
] as const)(
  'should honor the built-in stylesheet output setting for %j',
  async (output, { build }) => {
    const rsbuild = await build({
      config: {
        source: {
          entry: { index: './src/classes.js' },
        },
        // Each build uses the same entry with different in-memory output settings.
        performance: { buildCache: false },
        output,
      },
    });
    const files = rsbuild.getDistFiles();
    const stylesheets = findFiles(files, '.css');

    if (output.emitCss) {
      expect(stylesheets).toHaveLength(1);
      expect(files[stylesheets[0]]).toContain('padding:');
    } else {
      expect(stylesheets).toHaveLength(0);
    }

    if (output.target === 'node') {
      const nodeEntry = findFile(files, 'index.js');
      const className = execFileSync(process.execPath, [nodeEntry], {
        encoding: 'utf8',
      }).trim();
      expect(className).toMatch(/^title-/);
    }
  },
);
