import { expect, test } from '@e2e/helper';

test('should place a child into a named grid area declared in another CSS Module', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();

  const layoutBox = await page.locator('section').boundingBox();
  const itemBox = await page.getByText('Right').boundingBox();
  expect(layoutBox).not.toBeNull();
  expect(itemBox).not.toBeNull();
  expect(itemBox!.x - layoutBox!.x).toBe(100);
  expect(itemBox!.width).toBe(100);
});
