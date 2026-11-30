import { expect, test } from '@e2e/helper';

test.for([false, true])(
  'should import inline CSS as text with css=%s',
  async (css, { page, runBothServe }) => {
    await runBothServe(
      async ({ mode }) => {
        for (const key of ['aInline1', 'aInline2', 'aInline3', 'aInline4']) {
          const inline = await page.evaluate<string>(`window.${key}`);
          expect(inline).toContain(
            mode === 'dev' ? 'color: red' : 'body{color:red}',
          );
        }

        const bInline = await page.evaluate<string>('window.bInline');
        if (mode === 'dev') {
          expect(bInline).toContain('.title-class {');
          expect(bInline).toContain('font-size: 14px');
        } else {
          expect(bInline).toBe('.title-class{font-size:14px}');
        }
        const bStyles =
          await page.evaluate<Record<string, string>>('window.bStyles');
        expect(bStyles['title-class']).toBeTruthy();
        await expect(page.locator('body')).not.toHaveCSS(
          'color',
          'rgb(255, 0, 0)',
        );
      },
      { config: { css } },
    );
  },
);
