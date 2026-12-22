import { join } from 'node:path';
import { expect, test } from '@e2e/helper';
import type { RsbuildPlugin } from '@rsbuild/core';
import { rs } from 'rstack/test';

test('should retain only recent HMR updates and lazy chunks', async ({
  dev,
  page,
  copySrcDir,
  editFile,
}) => {
  const entry = join(await copySrcDir(), 'index.js');
  await dev({
    config: {
      server: { htmlFallback: false },
      source: {
        entry: { index: entry },
      },
    },
  });
  await page.evaluate('window.hmrState = 123');

  const editVersion = async (version: number) => {
    await editFile(entry, (code) =>
      code
        .replace(`version=${version - 1}`, `version=${version}`)
        .replace(`>${version - 1}<`, `>${version}<`),
    );
    await expect(page.locator('#test')).toHaveText(String(version));
  };

  const trackUpdateAssets = async (version: number) => {
    const [manifest, update, chunk] = await Promise.all([
      page.waitForResponse('**/updates/*.json'),
      page.waitForResponse('**/updates/*.js'),
      page.waitForResponse('**/static/js/async/*.js'),
      editVersion(version),
    ]);
    return [
      manifest.url(),
      update.url(),
      chunk.url(),
      `${update.url()}.map`,
      `${chunk.url()}.map`,
    ];
  };

  const firstUpdate = await trackUpdateAssets(1);
  await editVersion(2);
  await editVersion(3);
  for (const url of firstUpdate) {
    expect((await page.request.head(url)).status(), url).toBe(200);
  }

  using _clock = advanceGracePeriod();
  const latestUpdate = await trackUpdateAssets(4);
  for (const url of firstUpdate) {
    expect((await page.request.head(url)).status(), url).toBe(404);
  }
  for (const url of latestUpdate) {
    expect((await page.request.head(url)).status(), url).toBe(200);
  }
  expect(await page.evaluate('window.hmrState')).toBe(123);
});

function advanceGracePeriod() {
  const now = performance.now.bind(performance);
  return rs.spyOn(performance, 'now').mockImplementation(() => now() + 30_000);
}

test('should preserve assets still owned by another environment', async ({
  dev,
  page,
  copySrcDir,
  editFile,
}) => {
  const src = await copySrcDir();
  const entry = join(src, 'index.js');
  let emitSharedAsset = true;
  const { port } = await dev({
    config: {
      environments: {
        web: {
          source: {
            entry: { index: entry },
          },
        },
        other: {
          source: {
            entry: { other: join(src, 'other.js') },
          },
        },
      },
      plugins: [
        {
          name: 'shared-asset',
          setup(api) {
            api.processAssets(
              { stage: 'additional' },
              ({ compilation, sources, environment }) => {
                if (environment.name === 'other' || emitSharedAsset) {
                  compilation.emitAsset(
                    'shared.txt',
                    new sources.RawSource('shared'),
                  );
                }
              },
            );
          },
        } satisfies RsbuildPlugin,
      ],
    },
  });

  emitSharedAsset = false;
  await editFile(entry, (code) => code.replace('>0<', '>1<'));
  await expect(page.locator('#test')).toHaveText('1');

  using _clock = advanceGracePeriod();
  await editFile(entry, (code) => code.replace('>1<', '>2<'));
  await expect(page.locator('#test')).toHaveText('2');

  const response = await page.request.get(
    `http://localhost:${port}/shared.txt`,
  );
  expect(await response.text()).toBe('shared');
});
