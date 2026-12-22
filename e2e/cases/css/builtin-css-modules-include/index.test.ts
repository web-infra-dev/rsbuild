import { expect, test } from '@e2e/helper';

test.for(['local', 'pure'] as const)(
  'should scope additional files alongside .module.css in %s mode',
  async (mode, { buildPreview, page }) => {
    await buildPreview({
      config: {
        css: { modules: { mode } },
      },
    });

    const body = page.locator('body');
    await expect(body).toHaveClass('local-card local-title local-badge');
    await expect(body).toContainText('.local-title');
  },
);

test('should reject a global selector in an included file in pure mode', async ({
  build,
}) => {
  const rsbuild = await build({
    catchBuildError: true,
    config: {
      css: {
        modules: { mode: 'pure', include: [/page\.css$/] },
      },
      source: {
        entry: { index: './src/page.css' },
      },
    },
  });

  await rsbuild.expectLog('Selector is not pure');
});

test('should export local classes and inline CSS from included Less files in global mode on Node', async ({
  build,
}) => {
  await build({
    config: {
      css: { modules: { mode: 'global' } },
      output: { target: 'node' },
      source: {
        entry: { index: './src/node.js' },
      },
    },
  });

  const entry = './dist/index.js';
  const { active, text } = (await import(entry)) as {
    active: string;
    text: string;
  };
  expect(active).toBe('local-active');
  expect(text).toContain(`.${active}`);
  expect(text).toContain('.button');
});
