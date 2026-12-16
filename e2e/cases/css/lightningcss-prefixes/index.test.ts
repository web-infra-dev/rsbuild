import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

test('should add vendor prefixes by current browserslist', async ({
  runBoth,
}) => {
  await runBoth(({ mode, result }) => {
    const files = result.getDistFiles();

    if (mode === 'build') {
      const content = getFileContent(files, '.css');
      expect(content).toEqual(
        '@media (-webkit-min-device-pixel-ratio:2),(min-resolution:2dppx){.item{-webkit-user-select:none;-ms-user-select:none;user-select:none;background:-webkit-linear-gradient(#000,#fff);background:linear-gradient(#fff,#000);-webkit-transition:all .5s;transition:all .5s}}',
      );
    } else {
      const content = getFileContent(files, 'css/index.css');
      expect(content).toContain(
        `@media (-webkit-min-device-pixel-ratio: 2), (min-resolution: 2dppx) {
  .item {
    -webkit-user-select: none;
    -ms-user-select: none;
    user-select: none;
    background: -webkit-linear-gradient(top, #fff, #000);
    background: linear-gradient(#fff, #000);
    -webkit-transition: all .5s;
    transition: all .5s;
  }
}`,
      );
    }
  });
});

test.for([false, true])(
  'should allow a tools.lightningcssLoader callback to disable vendor prefixes with css=%s',
  async (css, { build }) => {
    const rsbuild = await build({
      config: {
        css,
        // The same entry was built with different in-memory loader options.
        performance: { buildCache: false },
        tools: {
          lightningcssLoader(options) {
            options.exclude = { vendorPrefixes: true };
          },
        },
      },
    });

    const content = getFileContent(rsbuild.getDistFiles(), '.css');
    expect(content).toContain('user-select:none');
    expect(content).not.toMatch(/-(webkit|ms)-user-select/);
  },
);
