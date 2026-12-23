import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@e2e/helper';

test('should import the original bytes with static and dynamic imports', async ({
  page,
  runBothServe,
}) => {
  const png = readFileSync(
    join(import.meta.dirname, '../../../assets/icon.png'),
  );
  const script = readFileSync(join(import.meta.dirname, 'src/value.ts'));

  await runBothServe(async () => {
    expect(await page.evaluate('window.png')).toEqual(new Uint8Array(png));
    expect(await page.evaluate('window.script')).toEqual(
      new Uint8Array(script),
    );
  });
});
