import { expect, test } from '@e2e/helper';

test('should preserve JavaScript data URIs imported as text or bytes', async ({
  page,
  runBothServe,
}) => {
  const source = 'export default (a) => a + 1;';
  await runBothServe(async () => {
    expect(await page.evaluate('window.result')).toEqual({
      value: 2,
      text: source,
      decoded: source,
    });
  });
});
