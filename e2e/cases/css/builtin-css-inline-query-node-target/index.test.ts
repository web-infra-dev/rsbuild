import { expect, test } from '@e2e/helper';

test('should return the same inline CSS in the browser and Node', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();

  const clientStyle = await page.locator('body').textContent();
  const entry = './dist-node/index.js';
  const { style } = await import(entry);
  expect(clientStyle).toBe(
    '.foo{-webkit-transition:all .5s;transition:all .5s}',
  );
  expect(style).toBe(clientStyle);
});
