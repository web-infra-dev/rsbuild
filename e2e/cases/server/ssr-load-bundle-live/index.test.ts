import { join } from 'node:path';
import { expect, test } from '@e2e/helper';
import { getRandomPort } from '@rstackjs/test-utils';

test('loads ESM bundles with live external bindings and dynamic chunks without VM modules', async ({
  copyNodeModules,
  execCli,
  logHelper,
  request,
}) => {
  await copyNodeModules();
  const port = await getRandomPort();
  execCli(`dev --port ${port}`, { env: { NODE_OPTIONS: '' } });
  await logHelper.expectBuildEnd();
  const response = await request.get(`http://localhost:${port}/check`);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({
    nativeVm: false,
    result: {
      before: 0,
      after: 1,
      reexported: 1,
      unbound: true,
      lazy: 'loaded',
    },
  });
});

test('keeps late dynamic imports in the build that loaded the entry', async ({
  copyNodeModules,
  copySrcDir,
  devOnly,
  editFile,
  logHelper,
}) => {
  await copyNodeModules();
  const src = await copySrcDir();
  const { server } = await devOnly({
    config: { source: { entry: { index: join(src, 'index.js') } } },
  });
  const load = () =>
    server!.environments.node.loadBundle<{
      observe: () => Promise<{ lazy: string }>;
    }>('index');

  const previous = await load();
  logHelper.clearLogs();
  await editFile(join(src, 'lazy.js'), (code) =>
    code.replace('loaded', 'rebuilt'),
  );
  await logHelper.expectBuildEnd();
  const current = await load();

  expect((await current.observe()).lazy).toBe('rebuilt');
  expect((await previous.observe()).lazy).toBe('loaded');
});
