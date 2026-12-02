import { expect, test } from '@e2e/helper';
import { findFiles } from '@rstackjs/test-utils';

test.for(['link', 'style'] as const)(
  'should preserve CSS exports without emitting styles in %s mode',
  async (exportType, { buildPreview, page }) => {
    const rsbuild = await buildPreview({
      config: {
        css: { exportType },
      },
    });

    const body = page.locator('body');
    await expect(body).toHaveClass(/^title-/);
    await expect(body).toContainText(/color:\s*red/);
    expect(findFiles(rsbuild.getDistFiles(), '.css')).toHaveLength(0);
    await expect(page.locator('style')).toHaveCount(0);
  },
);
