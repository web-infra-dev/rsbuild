import { join } from 'node:path';
import { expect, test } from '@e2e/helper';
import type { WebSocketRoute } from 'playwright';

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

for (const event of ['visibilitychange', 'online']) {
  test(`should immediately retry a pending HMR connection on ${event}`, async ({
    page,
    dev,
  }) => {
    const sockets: WebSocketRoute[] = [];
    await page.routeWebSocket(/rsbuild-hmr/, (socket) => {
      sockets.push(socket);
    });
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(60_000);
    await dev();

    const events = page.locator('#events');
    await expect(events).toHaveText('connected');
    await sockets[0].close();
    await expect(events).toHaveText('connected disconnected');

    const setHidden = (hidden: boolean) =>
      page.evaluate((hidden) => {
        Object.defineProperty(document, 'hidden', {
          configurable: true,
          value: hidden,
        });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    const goOnline = () =>
      page.evaluate(() => window.dispatchEvent(new Event('online')));

    if (event === 'visibilitychange') {
      await setHidden(true);
      await goOnline();
      await page.clock.fastForward(5000);
      expect(sockets).toHaveLength(1);
      await setHidden(false);
    } else {
      await goOnline();
    }

    await expect(events).toHaveText('connected disconnected connected');
    await page.clock.fastForward(5000);
    expect(sockets).toHaveLength(2);
  });
}
