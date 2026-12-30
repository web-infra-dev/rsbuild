import { expect, test } from '@e2e/helper';
import type { RsbuildPluginAPI } from '@rsbuild/core';

test('should render basic React component', async ({ page, runBothServe }) => {
  await runBothServe(async ({ mode, result }) => {
    const button = page.locator('#button');
    await expect(button).toHaveText('count: 0');
    await button.click();
    await expect(button).toHaveText('count: 1');

    if (mode === 'build') {
      const index = await result.getIndexBundle();
      expect(index).toContain('memo_cache_sentinel');
      const hookStart = index.indexOf('const useCounter = ()=>{');
      expect(hookStart).toBeGreaterThan(-1);
      const hookSnippet = index.slice(hookStart, hookStart + 400);
      expect(hookSnippet).toContain('compiler_runtime.c');
    }
  });
});

for (const name of ['jsdom', 'happy-dom', 'node']) {
  test(`should apply React Compiler according to the Rstest environment (${name})`, async ({
    build,
  }) => {
    const result = await build({
      callerName: 'rstest',
      config: {
        output: { target: 'node' },
        // The exposed test environment changes between builds of the same entry.
        performance: { buildCache: false },
        plugins: [
          {
            name: 'rstest-environment',
            setup(api: RsbuildPluginAPI) {
              api.expose('rstest', {
                getRstestConfig: () => ({ testEnvironment: { name } }),
              });
            },
          },
        ],
      },
    });

    const bundle = await result.getIndexBundle();
    expect(bundle.includes('react/compiler-runtime')).toBe(name !== 'node');
  });
}
