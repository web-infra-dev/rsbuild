import { expect, test } from '@e2e/helper';

test('should export original and camel-case keys by default', async ({
  dev,
  page,
}) => {
  await dev();
  await expect(page.locator('body')).toHaveText('foo-bar foo2bar fooBar');
});

test('should export only camel-case keys with camel-case-only', async ({
  buildPreview,
  page,
}) => {
  await buildPreview({
    config: {
      css: {
        modules: { exportsConvention: 'camel-case-only' },
      },
    },
  });
  await expect(page.locator('body')).toHaveText('foo2bar fooBar');
});
