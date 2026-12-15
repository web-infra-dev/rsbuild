import { expect, test } from '@e2e/helper';

test('should treat an excluded .module.css file as ordinary CSS', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 0, 0)');
});

test('should give exclude precedence over include for regular and inline imports', async ({
  buildPreview,
  page,
}) => {
  await buildPreview({
    config: {
      css: {
        modules: { include: [/\.css$/] },
      },
    },
  });

  const body = page.locator('body');
  await expect(body).toHaveClass('button local-card');
  await expect(body).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(body).toContainText('.theme');
});

test('should skip dependencies of excluded modules and export included classes on Node', async ({
  build,
}) => {
  await build({
    config: {
      css: {
        modules: { include: [/\.css$/] },
      },
      output: { target: 'node' },
      source: {
        entry: { index: './src/node.js' },
      },
    },
  });

  const entry = './dist/index.js';
  const { card } = await import(entry);
  expect(card).toBe('local-card');
});
