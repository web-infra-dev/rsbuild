import { expect, test } from '@e2e/helper';
import { findFile } from '@rstackjs/test-utils';

test('should ignore conflicting CSS order warnings by default', async ({
  build,
}) => {
  const rsbuild = await build();
  const files = rsbuild.getDistFiles();
  const cssFile = findFile(files, 'shared.css');
  expect(files[cssFile]).toContain('.a');
  expect(files[cssFile]).toContain('.b');
});

test('should report conflicting CSS order warnings when ignoreWarnings is cleared', async ({
  build,
}) => {
  const rsbuild = await build({
    config: {
      tools: {
        rspack(config) {
          config.ignoreWarnings = [];
        },
      },
    },
  });
  await rsbuild.expectWarning('Conflicting order');
});
