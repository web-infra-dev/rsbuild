import { join } from 'node:path';
import { expect, test } from '@e2e/helper';

test('should emit WebSocket connection events and resume HMR after reconnecting', async ({
  page,
  dev,
  devOnly,
  editFile,
  copySrcDir,
}) => {
  const tempSrc = await copySrcDir();

  const entry = {
    index: join(tempSrc, 'index.ts'),
  };

  const rsbuild = await dev({
    config: {
      source: { entry },
    },
  });

  const locator = page.locator('#test');
  await expect(locator).toHaveText('Hello Rsbuild!');

  const events = page.locator('#events');
  await expect(events).toHaveText('connected');

  const { port } = rsbuild;
  await rsbuild.close();
  await expect(events).toHaveText('connected disconnected');

  await devOnly({
    config: {
      server: { port },
      source: { entry },
    },
  });

  await expect(events).toHaveText('connected disconnected connected');

  await editFile(join(tempSrc, 'App.tsx'), (code) =>
    code.replace('Hello Rsbuild', 'Hello Test'),
  );
  await expect(locator).toHaveText('Hello Test!');
});

test('should emit disconnect when retries are disabled', async ({
  page,
  dev,
}) => {
  const rsbuild = await dev({
    config: {
      dev: {
        client: { reconnect: 0 },
      },
    },
  });
  const events = page.locator('#events');
  await expect(events).toHaveText('connected');
  await rsbuild.close();
  await expect(events).toHaveText('connected disconnected');
});
