import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLogger } from '../src/logger';
import { createChokidar } from '../src/server/watchFiles';

test('should log file watcher errors without throwing', async () => {
  const logger = createLogger();
  const logError = rstest.spyOn(logger, 'error').mockImplementation(() => {});
  const watcher = await createChokidar([], import.meta.dirname, {}, logger);
  const error = new Error(
    'ENOSPC: System limit for number of file watchers reached',
  );

  try {
    expect(() => watcher.emit('error', error)).not.toThrow();
    expect(logError).toHaveBeenCalledWith('File watcher error:', error);
  } finally {
    await watcher.close();
  }
});

test('should expand globs from the watcher cwd', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'rsbuild-watch-'));
  const cwd = path.join(root, 'watched');

  try {
    await mkdir(cwd);
    await writeFile(path.join(root, 'outside.txt'), '');
    await writeFile(path.join(cwd, 'inside.txt'), '');

    const watcher = await createChokidar(
      ['*.txt'],
      root,
      { cwd },
      createLogger(),
    );
    try {
      await once(watcher, 'ready');
      expect(watcher.getWatched()['.']).toEqual(['inside.txt']);
    } finally {
      await watcher.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
