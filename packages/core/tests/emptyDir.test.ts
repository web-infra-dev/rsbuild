import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EMPTY_DIR_CONCURRENCY, emptyDir } from '../src/helpers/fs';
import type { Logger } from '../src/logger';

const createdRoots: string[] = [];

function createRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'rsbuild-empty-dir-'));
  createdRoots.push(root);
  return root;
}

function createLogger(): Logger {
  return {
    debug: rstest.fn(),
  } as unknown as Logger;
}

function writeFiles(dir: string, count: number, prefix: string): void {
  for (let i = 0; i < count; i++) {
    writeFileSync(join(dir, `${prefix}-${i}.txt`), 'content');
  }
}

afterEach(() => {
  rstest.restoreAllMocks();
  for (const root of createdRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('emptyDir', () => {
  it('should remove files and nested directories', async () => {
    const root = createRoot();
    mkdirSync(join(root, 'a/b'), { recursive: true });
    writeFileSync(join(root, 'root.txt'), 'content');
    writeFileSync(join(root, 'a/a.txt'), 'content');
    writeFileSync(join(root, 'a/b/b.txt'), 'content');

    await emptyDir(root, createLogger());

    expect(readdirSync(root)).toEqual([]);
  });

  it('should preserve files and directories matched by keep patterns', async () => {
    const root = createRoot();
    mkdirSync(join(root, 'keep-dir'));
    mkdirSync(join(root, 'remove-dir'));
    writeFileSync(join(root, 'keep.txt'), 'content');
    writeFileSync(join(root, 'remove.txt'), 'content');
    writeFileSync(join(root, 'keep-dir/inside.txt'), 'content');
    writeFileSync(join(root, 'remove-dir/inside.txt'), 'content');

    await emptyDir(root, createLogger(), [/keep\.txt$/, /keep-dir/]);

    expect(existsSync(join(root, 'keep.txt'))).toBe(true);
    expect(existsSync(join(root, 'keep-dir/inside.txt'))).toBe(true);
    expect(existsSync(join(root, 'remove.txt'))).toBe(false);
    expect(existsSync(join(root, 'remove-dir/inside.txt'))).toBe(false);

    // Keep patterns preserve directories, including empty non-matching ones.
    // This matches the existing emptyDir behavior and is intentionally not
    // changed by the concurrency fix.
    expect(existsSync(join(root, 'keep-dir'))).toBe(true);
    expect(existsSync(join(root, 'remove-dir'))).toBe(true);
    expect(readdirSync(join(root, 'remove-dir'))).toEqual([]);
  });

  it('should skip a missing directory when checkExists is true', async () => {
    const root = createRoot();
    const missing = join(root, 'missing');
    const logger = createLogger();

    await expect(emptyDir(missing, logger)).resolves.toBeUndefined();
    expect(logger.debug).not.toHaveBeenCalled();
  });

  it('should log and resolve when a missing directory is checked implicitly', async () => {
    const root = createRoot();
    const missing = join(root, 'missing');
    const logger = createLogger();

    await expect(emptyDir(missing, logger, [], false)).resolves.toBeUndefined();
    expect(logger.debug).toHaveBeenCalled();
  });

  it('should remove symlinks without following them', async () => {
    if (process.platform === 'win32') {
      return;
    }

    const root = createRoot();
    const outside = createRoot();
    writeFileSync(join(outside, 'keep.txt'), 'content');
    symlinkSync(outside, join(root, 'link'), 'dir');

    await emptyDir(root, createLogger());

    expect(existsSync(join(outside, 'keep.txt'))).toBe(true);
    expect(readdirSync(root)).toEqual([]);
  });

  it('should bound concurrent file operations', async () => {
    const root = createRoot();
    writeFiles(root, 80, 'file');

    const originalUnlink = fs.promises.unlink.bind(fs.promises);
    let active = 0;
    let maxActive = 0;
    const unlinkSpy = rstest
      .spyOn(fs.promises, 'unlink')
      .mockImplementation(async (filePath) => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 2));
        try {
          await originalUnlink(filePath);
        } finally {
          active--;
        }
      });

    try {
      await emptyDir(root, createLogger());
    } finally {
      unlinkSpy.mockRestore();
    }

    expect(maxActive).toBeLessThanOrEqual(EMPTY_DIR_CONCURRENCY);
    expect(maxActive).toBeGreaterThan(1);
    expect(readdirSync(root)).toEqual([]);
  });

  it('should bound concurrent operations across nested directories', async () => {
    const root = createRoot();
    for (let i = 0; i < 4; i++) {
      const dir = join(root, `dir-${i}`);
      mkdirSync(join(dir, 'nested'), { recursive: true });
      writeFiles(dir, 20, `file-${i}`);
      writeFiles(join(dir, 'nested'), 20, `nested-${i}`);
    }

    const originalUnlink = fs.promises.unlink.bind(fs.promises);
    const originalRmdir = fs.promises.rmdir.bind(fs.promises);
    let active = 0;
    let maxActive = 0;

    const track = async <T>(operation: () => Promise<T>): Promise<T> => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      try {
        return await operation();
      } finally {
        active--;
      }
    };

    const unlinkSpy = rstest
      .spyOn(fs.promises, 'unlink')
      .mockImplementation((filePath) => track(() => originalUnlink(filePath)));
    const rmdirSpy = rstest
      .spyOn(fs.promises, 'rmdir')
      .mockImplementation((dirPath) => track(() => originalRmdir(dirPath)));

    try {
      await emptyDir(root, createLogger());
    } finally {
      unlinkSpy.mockRestore();
      rmdirSpy.mockRestore();
    }

    expect(maxActive).toBeLessThanOrEqual(EMPTY_DIR_CONCURRENCY);
    expect(maxActive).toBeGreaterThan(1);
    expect(readdirSync(root)).toEqual([]);
  });
});
