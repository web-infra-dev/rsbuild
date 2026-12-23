import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@e2e/helper';

test('should apply query transforms and skip extension-based transforms for raw imports', async ({
  page,
  runBothServe,
}) => {
  const read = (file: string) =>
    readFileSync(join(import.meta.dirname, file), 'utf8');
  const source = read('src/value.js');
  const svg = read('../../../assets/circle.svg');

  await runBothServe(async () => {
    expect(await page.evaluate('window.result')).toEqual({
      markdown: read('src/example.md'),
      value: 'changed',
      raw: source,
      rawByQuery: `${source}// by query`,
      inline: svg,
      url: svg,
      worker: source,
      pngUrl: expect.stringMatching(/^data:image\/png/),
      svgUrl: expect.stringMatching(/^data:image\/svg\+xml/),
    });
  });
});
