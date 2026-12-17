import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { runInNewContext } from 'node:vm';
import {
  isCI,
  isPlainObject,
  isWebTarget,
  pick,
  prettyTime,
} from '../src/helpers';
import {
  dedupeNestedPaths,
  getCommonParentPath,
  relativeWithin,
} from '../src/helpers/path';
import { readPackageJsonByPath } from '../src/helpers/packageJson';
import { ensureAssetPrefix, removeTailingSlash } from '../src/helpers/url';
import { getRoutes, normalizeUrl } from '../src/server/helper';
import type { InternalContext, RsbuildTarget } from '../src/types';

it.each<[string | undefined, boolean]>([
  [undefined, false],
  ['', false],
  ['false', false],
  ['true', true],
  ['1', true],
  ['0', true],
])('should detect CI=%s as %s', (value, expected) => {
  rstest.stubEnv('CI', value);
  expect(isCI()).toBe(expected);
});

describe('readPackageJsonByPath', () => {
  it('should read package.json from specified path', async () => {
    const root = mkdtempSync(join(tmpdir(), 'rsbuild-package-json-'));
    const packageJsonPath = join(root, 'package.json');
    writeFileSync(
      packageJsonPath,
      JSON.stringify({
        name: 'test-package',
        dependencies: {
          foo: '1.0.0',
        },
      }),
    );

    await expect(readPackageJsonByPath(packageJsonPath)).resolves.toEqual({
      name: 'test-package',
      dependencies: {
        foo: '1.0.0',
      },
    });
  });

  it('should return undefined when package.json does not exist or is invalid', async () => {
    const missingPath = join(
      mkdtempSync(join(tmpdir(), 'rsbuild-package-json-')),
      'package.json',
    );
    await expect(readPackageJsonByPath(missingPath)).resolves.toBeUndefined();

    const invalidRoot = mkdtempSync(join(tmpdir(), 'rsbuild-package-json-'));
    const invalidPath = join(invalidRoot, 'package.json');
    writeFileSync(invalidPath, '{ invalid json');
    await expect(readPackageJsonByPath(invalidPath)).resolves.toBeUndefined();
  });
});

test('should get routes only for served environments', () => {
  const cwd = import.meta.dirname;
  expect(
    getRoutes({
      distPath: join(cwd, 'dist'),
      normalizedConfig: {
        server: {
          base: '/',
        },
      },
      environmentList: [
        {
          distPath: join(cwd, 'dist'),
          htmlPaths: {
            index: 'index.html',
          },
          config: {
            server: {},
            output: {
              target: 'web',
              distPath: {
                html: '/',
              },
            },
            html: {
              outputStructure: 'flat',
            },
          },
        },
        {
          distPath: join(cwd, 'dist/web1'),
          htmlPaths: {
            index: 'index.html',
          },
          config: {
            server: {},
            output: {
              target: 'web',
              distPath: {
                html: '/',
              },
            },
            html: {
              outputStructure: 'flat',
            },
          },
        },
        {
          distPath: join(cwd, 'dist/web2'),
          htmlPaths: {
            index: 'index.html',
            main: 'main.html',
          },
          config: {
            server: {},
            output: {
              target: 'web',
              distPath: {
                html: '/',
              },
            },
            html: {
              outputStructure: 'nested',
            },
          },
        },
        {
          distPath: join(cwd, 'dist/disabled'),
          htmlPaths: {
            index: 'index.html',
          },
          config: {
            server: { serveAssets: false },
            output: {
              target: 'web',
              distPath: {
                html: '/',
              },
            },
            html: {
              outputStructure: 'flat',
            },
          },
        },
      ],
    } as unknown as InternalContext),
  ).toEqual([
    {
      entryName: 'index',
      pathname: '/',
    },
    {
      entryName: 'index',
      pathname: '/web1/',
    },
    {
      entryName: 'index',
      pathname: '/web2/index',
    },
    {
      entryName: 'main',
      pathname: '/web2/main',
    },
  ]);
});

test('should format time correctly', () => {
  expect(prettyTime(0.0012)).toEqual('0.001s');
  expect(prettyTime(0.0123)).toEqual('0.01s');
  expect(prettyTime(0.1234)).toEqual('0.12s');
  expect(prettyTime(1.234)).toEqual('1.23s');
  expect(prettyTime(12.34)).toEqual('12.3s');
  expect(prettyTime(59.96)).toEqual('1m');
  expect(prettyTime(120)).toEqual('2m');
  expect(prettyTime(119.96)).toEqual('2m');
  expect(prettyTime(123.4)).toEqual('2m 3.4s');
  expect(prettyTime(1234)).toEqual('20m 34s');
  expect(prettyTime(1234.5)).toEqual('20m 34.5s');
});

describe('pick', () => {
  it('should pick from object correctly', () => {
    expect(pick({ foo: 1, bar: 2 }, ['foo'])).toEqual({ foo: 1 });
  });

  it('should not pick undefined properties', () => {
    expect(pick({ foo: undefined, bar: undefined }, ['foo'])).toEqual({});
  });

  it('should pick multiple properties', () => {
    expect(pick({ foo: 1, bar: 2, baz: 3 }, ['foo', 'bar'])).toEqual({
      foo: 1,
      bar: 2,
    });
  });

  it('should handle empty keys array', () => {
    expect(pick({ foo: 1, bar: 2 }, [])).toEqual({});
  });

  it('should handle non-existent keys', () => {
    expect(pick({ foo: 1 }, ['bar' as any])).toEqual({});
  });

  it('should pick falsy values correctly', () => {
    expect(
      pick({ foo: 0, bar: false, baz: null, qux: '' }, [
        'foo',
        'bar',
        'baz',
        'qux',
      ]),
    ).toEqual({
      foo: 0,
      bar: false,
      baz: null,
      qux: '',
    });
  });
});

it('should normalize URLs correctly', () => {
  expect(normalizeUrl('https://www.example.com/static//a')).toBe(
    'https://www.example.com/static/a',
  );

  expect(normalizeUrl('https://www.example.com/static/a')).toBe(
    'https://www.example.com/static/a',
  );

  expect(normalizeUrl('https://www.example.com/static/')).toBe(
    'https://www.example.com/static/',
  );
});

it('should remove trailing slashes correctly', () => {
  expect(removeTailingSlash('/base')).toBe('/base');
  expect(removeTailingSlash('/base/')).toBe('/base');
  expect(removeTailingSlash('/base///')).toBe('/base');
  expect(removeTailingSlash('/')).toBe('');
  expect(removeTailingSlash('')).toBe('');
});

describe('ensureAssetPrefix', () => {
  const ASSET_PREFIX = 'https://www.example.com/static/';
  const CAPITAL_ASSET_PREFIX = 'https://www.{{CDN}}.com/{{CDN_PATH}}/';

  it('should handle relative URLs', () => {
    expect(ensureAssetPrefix('foo/bar.js', ASSET_PREFIX)).toBe(
      'https://www.example.com/static/foo/bar.js',
    );
    expect(ensureAssetPrefix('foo/bar.js', '')).toBe('foo/bar.js');
    expect(ensureAssetPrefix('foo/bar.js', '/')).toBe('/foo/bar.js');
    expect(ensureAssetPrefix('/foo/bar.js', ASSET_PREFIX)).toBe(
      'https://www.example.com/static/foo/bar.js',
    );
    expect(ensureAssetPrefix('/foo/bar.js', '/')).toBe('/foo/bar.js');
  });

  it('should distinguish HTTP schemes from relative directory names', () => {
    expect(ensureAssetPrefix('app.js', 'https-static/')).toBe(
      'https-static/app.js',
    );
    expect(ensureAssetPrefix('app.js', 'HTTPS://cdn.example.com/')).toBe(
      'HTTPS://cdn.example.com/app.js',
    );
  });

  it('should keep parent paths within the asset origin', () => {
    expect(ensureAssetPrefix('../app.js', 'HTTPS://cdn.example.com/')).toBe(
      'HTTPS://cdn.example.com/app.js',
    );
    expect(
      ensureAssetPrefix('../../app.js', '//cdn.example.com:8080/js/'),
    ).toBe('//cdn.example.com:8080/app.js');
  });

  it('should handle absolute URLs', () => {
    expect(ensureAssetPrefix('/foo/bar.js', ASSET_PREFIX)).toBe(
      'https://www.example.com/static/foo/bar.js',
    );
    expect(ensureAssetPrefix('/foo/bar.js', '/')).toBe('/foo/bar.js');
  });

  it('should handle absolute URLs with hostname and protocol', () => {
    expect(ensureAssetPrefix('http://foo.com/bar.js', ASSET_PREFIX)).toBe(
      'http://foo.com/bar.js',
    );
    expect(ensureAssetPrefix('http://foo.com/bar.js', '/')).toBe(
      'http://foo.com/bar.js',
    );
  });

  it('should handle absolute URLs with double slash', () => {
    expect(ensureAssetPrefix('//foo.com/bar.js', ASSET_PREFIX)).toBe(
      '//foo.com/bar.js',
    );
    expect(ensureAssetPrefix('//foo.com/bar.js', '/')).toBe('//foo.com/bar.js');
    expect(ensureAssetPrefix('/bar.js', '//foo.com')).toBe('//foo.com/bar.js');
  });

  it('should keep the original URL', () => {
    expect(ensureAssetPrefix('foo/bar.js', CAPITAL_ASSET_PREFIX)).toBe(
      'https://www.{{CDN}}.com/{{CDN_PATH}}/foo/bar.js',
    );
    expect(ensureAssetPrefix('/foo/bar.js', CAPITAL_ASSET_PREFIX)).toBe(
      'https://www.{{CDN}}.com/{{CDN_PATH}}/foo/bar.js',
    );
  });
});

describe('getCommonParentPath', () => {
  const normalize = (p: string) => p.replaceAll('/', sep);

  it('should return the common parent path for given paths', () => {
    const paths = [
      normalize('/home/user/project/dist'),
      normalize('/home/user/project/dist/sub1'),
      normalize('/home/user/project/dist/sub2'),
    ];
    const result = getCommonParentPath(paths);
    expect(result).toBe(normalize('/home/user/project/dist'));

    const paths2 = [
      normalize('/home/user/project/dist1'),
      normalize('/home/user/project/dist2'),
    ];
    const result2 = getCommonParentPath(paths2);
    expect(result2).toBe(normalize('/home/user/project'));
  });

  it('should return empty string if there is no common parent path', () => {
    const paths = [
      normalize('/home/user/project/dist'),
      normalize('/home2/user/project/dist'),
    ];
    const result = getCommonParentPath(paths);
    expect(result).toBe('');
  });

  it('should handle single path input', () => {
    const paths = [normalize('/home/user/project/dist1')];
    const result = getCommonParentPath(paths);
    expect(result).toBe(normalize('/home/user/project/dist1'));
  });
});

describe('relativeWithin', () => {
  it.each<[string, string, string | undefined]>([
    ['project/dist', 'project/dist', ''],
    ['project/dist/', 'project/dist/.', ''],
    ['project/dist', 'project/dist/src/index.js', join('src', 'index.js')],
    [
      'project/dist',
      'project/dist/..cache/index.js',
      join('..cache', 'index.js'),
    ],
    ['project/dist', 'project/dist/src/../index.js', 'index.js'],
    ['project/dist', 'project', undefined],
    ['project/dist', 'project/dist-legacy', undefined],
    ['project/dist', 'project/dist/../shared', undefined],
  ])('should resolve %s to %s as %s', (parent, target, expected) => {
    expect(relativeWithin(parent, target)).toBe(expected);
  });
});

test('should dedupeNestedPaths correctly', () => {
  expect(
    dedupeNestedPaths([
      'package/to/root/dist/web1',
      'package/to/root/dist/web2',
      'package/to/root/dist',
    ]),
  ).toEqual(['package/to/root/dist']);

  expect(
    dedupeNestedPaths([
      'package/to/root',
      'package/to/root/dist/web2',
      'package/to/root/dist',
    ]),
  ).toEqual(['package/to/root']);

  expect(
    dedupeNestedPaths([
      'package/to/root/dist/web1',
      'package/to/root/dist/web2',
      'package/to/root/dist/web3',
      'package/to/root/dist/web3',
    ]),
  ).toEqual([
    'package/to/root/dist/web1',
    'package/to/root/dist/web2',
    'package/to/root/dist/web3',
  ]);

  expect(
    dedupeNestedPaths(['package/to/root/dist', 'package/to/root/dist-legacy']),
  ).toEqual(['package/to/root/dist', 'package/to/root/dist-legacy']);
});

test('should dedupe nested paths with names starting with two dots', () => {
  expect(
    dedupeNestedPaths(['package/to/root/dist', 'package/to/root/dist/..cache']),
  ).toEqual(['package/to/root/dist']);
});

test('should detect web targets correctly', () => {
  // Test with single targets
  expect(isWebTarget('web')).toBe(true);
  expect(isWebTarget('node')).toBe(false);

  // Test with arrays
  expect(isWebTarget(['web'])).toBe(true);
  expect(isWebTarget(['node'])).toBe(false);
  expect(isWebTarget(['web', 'node'])).toBe(true);
  expect(isWebTarget(['node'])).toBe(false);

  // Test web-worker target
  expect(isWebTarget('web-worker')).toBe(true);
  expect(isWebTarget(['web-worker'])).toBe(true);
  expect(isWebTarget(['web-worker', 'node'])).toBe(true);
  expect(isWebTarget('web-worker-special' as RsbuildTarget)).toBe(false);
  expect(isWebTarget('something-web-worker-else' as RsbuildTarget)).toBe(false);
});

describe('isPlainObject', () => {
  it('should recognize plain objects from another realm', () => {
    expect(isPlainObject(runInNewContext('({ foo: "bar" })'))).toBe(true);
    expect(isPlainObject(runInNewContext('Object.create(null)'))).toBe(true);
  });

  it.each([
    'Object.create({})',
    'new (class TestClass {})()',
    '[]',
    'new Date()',
    '/regex/',
  ])('should reject %s from another realm', (expression) => {
    expect(isPlainObject(runInNewContext(expression))).toBe(false);
  });

  it('should return true for plain objects', () => {
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject({ foo: 'bar' })).toBe(true);
    expect(isPlainObject(Object.create(null))).toBe(true);
  });

  it('should return false for non-plain objects', () => {
    expect(isPlainObject(null)).toBe(false);
    expect(isPlainObject(undefined)).toBe(false);
    expect(isPlainObject('string')).toBe(false);
    expect(isPlainObject(123)).toBe(false);
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject(new Date())).toBe(false);
    expect(isPlainObject(/regex/)).toBe(false);

    class TestClass {}
    expect(isPlainObject(new TestClass())).toBe(false);
  });
});
