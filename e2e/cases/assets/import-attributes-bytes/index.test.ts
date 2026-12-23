import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@e2e/helper';

const assetsDir = join(import.meta.dirname, '../../../assets');
const png = new Uint8Array(readFileSync(join(assetsDir, 'icon.png')));

test('should import the original bytes with static and dynamic imports', async ({
  page,
  runBothServe,
}) => {
  const script = readFileSync(join(import.meta.dirname, 'src/value.ts'));

  await runBothServe(async () => {
    expect(await page.evaluate('window.png')).toEqual(png);
    expect(await page.evaluate('window.script')).toEqual(
      new Uint8Array(script),
    );
  });
});

test('should preserve bytes when assetsInclude matches the asset directory', async ({
  page,
  runBothServe,
}) => {
  await runBothServe(
    async () => {
      expect(await page.evaluate('window.png')).toEqual(png);
    },
    {
      config: {
        source: { assetsInclude: assetsDir },
      },
    },
  );
});
