import fs from 'node:fs';
import path from 'node:path';
import type { Logger } from '../logger';
import type { Rspack } from '../types';
import { toPosixPath } from './path';

export const isFileSync = (filePath: string): boolean | undefined => {
  try {
    return fs.statSync(filePath, { throwIfNoEntry: false })?.isFile();
  } catch {
    return false;
  }
};

export function isEmptyDir(path: string): boolean {
  const files = fs.readdirSync(path);
  return files.length === 0 || (files.length === 1 && files[0] === '.git');
}

/**
 * Find first already exists file.
 * @param files - Absolute file paths with extension.
 * @returns The file path if exists, or false if no file exists.
 */
export const findExists = (files: string[]): string | false => {
  for (const file of files) {
    if (isFileSync(file)) {
      return file;
    }
  }
  return false;
};

export async function pathExists(path: string): Promise<boolean> {
  return fs.promises
    .access(path)
    .then(() => true)
    .catch(() => false);
}

export async function isFileExists(file: string): Promise<boolean> {
  return fs.promises
    .access(file, fs.constants.F_OK)
    .then(() => true)
    .catch(() => false);
}

export function fileExistsByCompilation(
  { inputFileSystem }: Rspack.Compilation,
  filePath: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (!inputFileSystem) {
      resolve(false);
      return;
    }
    inputFileSystem.stat(filePath, (err, stats) => {
      if (err) {
        resolve(false);
      } else {
        resolve(Boolean(stats?.isFile()));
      }
    });
  });
}

/**
 * Read file asynchronously using Rspack compiler's filesystem.
 */
export function readFileAsync(
  fs: NonNullable<
    Rspack.Compilation['inputFileSystem'] | Rspack.OutputFileSystem
  >,
  filename: string,
): Promise<Buffer | string> {
  return new Promise((resolve, reject) => {
    fs.readFile(filename, (err, data) => {
      if (err) {
        reject(err);
        return;
      }
      if (data === undefined) {
        reject(
          new Error(`Failed to read file: ${filename}, data is undefined`),
        );
        return;
      }
      resolve(data);
    });
  });
}

/**
 * Maximum number of filesystem operations performed concurrently by
 * `emptyDir`.
 *
 * Directory traversal itself is not limited by this budget: a directory task
 * must be able to wait for its children without holding a filesystem slot,
 * otherwise nested directories could deadlock. The per-directory worker pool
 * below bounds how many entries are processed at once.
 */
export const EMPTY_DIR_CONCURRENCY = 16;

type ConcurrencyLimiter = <T>(task: () => Promise<T>) => Promise<T>;

function createConcurrencyLimiter(concurrency: number): ConcurrencyLimiter {
  let active = 0;
  let nextWaiter = 0;
  const waiters: Array<(() => void) | undefined> = [];

  const acquire = (): Promise<void> => {
    if (active < concurrency) {
      active++;
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      waiters.push(resolve);
    });
  };

  const release = () => {
    const waiter = waiters[nextWaiter];
    if (waiter) {
      // Release the closure as soon as it is consumed instead of retaining it
      // until the whole queue drains.
      waiters[nextWaiter] = undefined;
      nextWaiter++;
      if (nextWaiter === waiters.length) {
        waiters.length = 0;
        nextWaiter = 0;
      }
      // Transfer the slot directly to the next waiter.
      waiter();
      return;
    }

    // No waiters: reset the queue and release the slot.
    waiters.length = 0;
    nextWaiter = 0;
    active--;
  };

  return async <T>(task: () => Promise<T>): Promise<T> => {
    await acquire();
    try {
      return await task();
    } finally {
      release();
    }
  };
}

/**
 * Runs `callback` for every item with at most `concurrency` callbacks in
 * flight. Unlike a filesystem limiter, this is scoped to one directory so a
 * callback can await a recursive directory cleanup without blocking siblings
 * or deadlocking.
 */
async function forEachWithConcurrency<T>(
  items: T[],
  concurrency: number,
  callback: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (true) {
        const current = index++;
        if (current >= items.length) {
          return;
        }
        await callback(items[current]);
      }
    },
  );

  await Promise.all(workers);
}

async function emptyDirInternal(
  dir: string,
  logger: Logger,
  keep: RegExp[],
  limit: ConcurrencyLimiter,
): Promise<void> {
  try {
    const entries = await limit(() =>
      fs.promises.readdir(dir, {
        withFileTypes: true,
      }),
    );

    await forEachWithConcurrency(
      entries,
      EMPTY_DIR_CONCURRENCY,
      async (entry) => {
        const fullPath = path.join(dir, entry.name);
        if (keep.length) {
          const posixFullPath = toPosixPath(fullPath);
          if (keep.some((regex) => regex.test(posixFullPath))) {
            return;
          }
        }

        if (entry.isDirectory()) {
          // Do not hold a limiter slot while cleaning descendants; otherwise
          // nested directories can exhaust the budget and deadlock.
          await emptyDirInternal(fullPath, logger, keep, limit);
          if (!keep.length) {
            await limit(() => fs.promises.rmdir(fullPath));
          }
        } else {
          await limit(() => fs.promises.unlink(fullPath));
        }
      },
    );
  } catch (err) {
    logger.debug(`failed to empty dir: ${dir}`);
    logger.debug(err);
  }
}

export async function emptyDir(
  dir: string,
  logger: Logger,
  keep: RegExp[] = [],
  checkExists = true,
): Promise<void> {
  if (checkExists && !(await pathExists(dir))) {
    return;
  }

  // All operations across the recursive traversal share one limiter so a
  // large tree cannot create an unbounded number of in-flight file operations.
  const limit = createConcurrencyLimiter(EMPTY_DIR_CONCURRENCY);
  await emptyDirInternal(dir, logger, keep, limit);
}
