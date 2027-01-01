import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@e2e/helper';
import { getFileContent } from '@rstackjs/test-utils';

test('should invalidate the build cache when the PostCSS config changes', async ({
  build,
}) => {
  const cwd = await mkdtemp(join(tmpdir(), 'rsbuild-postcss-cache-'));

  const buildWithMarker = async (marker: string) => {
    await writeFile(
      join(cwd, 'postcss.config.mjs'),
      `export default {
        plugins: [{
          postcssPlugin: 'marker',
          Declaration(decl) { decl.value = '${marker}'; },
        }],
      };`,
    );
    const rsbuild = await build({
      cwd,
      config: {
        performance: {
          buildCache: true,
        },
      },
    });
    return getFileContent(rsbuild.getDistFiles(), 'index.css');
  };

  try {
    await writeFile(join(cwd, 'package.json'), '{}');
    await cp(join(import.meta.dirname, 'src'), join(cwd, 'src'), {
      recursive: true,
    });

    expect(await buildWithMarker('first')).toContain('--marker:first');
    expect(await buildWithMarker('second')).toContain('--marker:second');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
