import { readFileSync } from 'node:fs';
import { expect, test } from '@e2e/helper';

test('should import CSS as source text or an asset URL with built-in CSS', async ({
  page,
  runBothServe,
}) => {
  const source = readFileSync(
    new URL('./src/style.css', import.meta.url),
    'utf8',
  );

  await runBothServe(async () => {
    const body = page.locator('body');
    await expect(body).toHaveCSS('color', 'rgb(0, 0, 255)');
    expect(await page.evaluate('window.cssSources')).toEqual([source, source]);

    await expect(body).toHaveCSS('opacity', '1');
    const url = await page.evaluate<string>('window.assetURL');
    expect(new URL(url).pathname).toMatch(/^\/static\/assets\//);
    await page.addStyleTag({ url });
    await expect(body).toHaveCSS('opacity', '0.5');
  });
});
