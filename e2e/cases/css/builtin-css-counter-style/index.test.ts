import { expect, test } from '@e2e/helper';

test('should apply a @counter-style declared in another CSS Module', async ({
  buildPreview,
  page,
}) => {
  await buildPreview();

  await expect(page.locator('ul')).toHaveCSS('list-style-type', 'badge');

  const counterRuleNames = await page.evaluate(() =>
    Array.from(document.styleSheets).flatMap((sheet) =>
      Array.from(sheet.cssRules).flatMap((rule) =>
        'symbols' in rule && 'name' in rule && typeof rule.name === 'string'
          ? [rule.name]
          : [],
      ),
    ),
  );
  expect(counterRuleNames).toEqual(['badge']);
});
