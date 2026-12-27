import { runInNewContext } from 'node:vm';
import { defaultAllowedOrigins, type RsbuildConfig, type Rspack } from '../src';
import { mergeRsbuildConfig } from '../src/mergeConfig';

describe('mergeRsbuildConfig', () => {
  it('should treat css: true as an empty CSS options object when merging', () => {
    const enabled: RsbuildConfig = { css: true };
    const options: RsbuildConfig = { css: { modules: { namedExports: true } } };

    expect(mergeRsbuildConfig(enabled, options)).toEqual(options);
    expect(mergeRsbuildConfig(options, enabled)).toEqual(options);
    expect(mergeRsbuildConfig(options, { css: false })).toEqual({ css: false });
    expect(mergeRsbuildConfig(options, { css: false }, enabled)).toEqual({
      css: {},
    });
  });

  it.each(['include', 'exclude'])(
    'should concatenate css.modules.%s conditions',
    (key) => {
      const pattern = /\.scoped\.css$/;
      const match = (file: string) => file.endsWith('.local.css');
      const config = mergeRsbuildConfig(
        { css: { modules: { [key]: [pattern] } } },
        { css: { modules: { [key]: [match] } } },
      );
      expect(config.css).toEqual({ modules: { [key]: [pattern, match] } });
    },
  );

  it('should merge and clone config objects from another realm', () => {
    const config: RsbuildConfig = runInNewContext(`({
      source: { entry: { index: './src/index.ts' } },
    })`);

    const merged = mergeRsbuildConfig(
      { source: { decorators: { version: '2023-11' } } },
      config,
    );

    expect(merged.source).toEqual({
      decorators: { version: '2023-11' },
      entry: { index: './src/index.ts' },
    });

    merged.source!.entry!.index = './src/main.ts';
    expect(config.source!.entry!.index).toBe('./src/index.ts');
  });

  it('should preserve and override symbol properties', () => {
    const key = Symbol('loader');
    const loader = () => {};
    const override = () => {};
    const config: { [key]?: () => void } = { [key]: loader };

    const merged = mergeRsbuildConfig(config, {}, { [key]: undefined });

    expect(merged[key]).toBe(loader);
    expect(mergeRsbuildConfig(merged, { [key]: override })[key]).toBe(override);
  });

  it('should use `false` to replace empty object', () => {
    expect(
      mergeRsbuildConfig(
        { tools: { htmlPlugin: {} } },
        { tools: { htmlPlugin: false } },
      ),
    ).toEqual({
      tools: { htmlPlugin: false },
    });
  });

  test('should set value when target value is not undefined', () => {
    expect(
      mergeRsbuildConfig(
        { resolve: { alias: {} } },
        { output: { minify: false } },
      ),
    ).toEqual({
      resolve: {
        alias: {},
      },
      output: {
        minify: false,
      },
    });
  });

  test('should ignore undefined property', () => {
    const noop = () => ({});
    const config = mergeRsbuildConfig(
      { resolve: { alias: {} } },
      { resolve: { alias: undefined } },
      { tools: { rspack: noop } },
      { tools: { rspack: undefined } },
    );
    expect(config).toEqual({
      resolve: {
        alias: {},
      },
      tools: {
        rspack: noop,
      },
    });
  });

  test('should keep single function value', () => {
    const config = mergeRsbuildConfig(
      { tools: { rspack: undefined } },
      { tools: { rspack: () => ({}) } },
    );
    expect(typeof config.tools?.rspack).toEqual('function');
  });

  test('should merge string and string[] correctly', () => {
    expect(
      mergeRsbuildConfig(
        {
          source: {
            preEntry: './a.js',
          },
        },
        {
          source: {
            preEntry: ['./b.js', './c.js'],
          },
        },
      ),
    ).toEqual({
      source: {
        preEntry: ['./a.js', './b.js', './c.js'],
      },
    });
  });

  test('should deep merge object correctly', () => {
    expect(
      mergeRsbuildConfig(
        {
          output: {
            distPath: {
              root: 'foo',
              image: 'foo-image',
            },
          },
        },
        {
          output: {
            distPath: {
              root: 'bar',
              svg: 'bar-svg',
            },
          },
        },
      ),
    ).toEqual({
      output: {
        distPath: {
          root: 'bar',
          image: 'foo-image',
          svg: 'bar-svg',
        },
      },
    });
  });

  test('should merge function and object correctly', () => {
    const rspackFn = (config: Rspack.Configuration) => {
      config.devtool = 'source-map';
    };

    expect(
      mergeRsbuildConfig(
        {
          tools: {
            rspack: {
              devtool: 'eval-cheap-source-map',
            },
          },
        },
        {
          tools: { rspack: rspackFn },
        },
      ),
    ).toEqual({
      tools: {
        rspack: [{ devtool: 'eval-cheap-source-map' }, rspackFn],
      },
    });
  });

  it('should not modify the original objects', () => {
    const obj: RsbuildConfig = {
      source: { include: ['1'] },
    };
    const other1: RsbuildConfig = {
      source: { include: ['2'] },
    };
    const other2: RsbuildConfig = {
      source: { include: ['3'] },
    };

    const res = mergeRsbuildConfig(obj, other1, other2);

    expect(res).toEqual({
      source: {
        include: ['1', '2', '3'],
      },
    });

    expect(obj).toEqual({ source: { include: ['1'] } });
    expect(other1).toEqual({
      source: { include: ['2'] },
    });
    expect(other2).toEqual({
      source: { include: ['3'] },
    });
  });

  it('should not modify the original objects when the merged config is modified', () => {
    const obj: RsbuildConfig = {
      resolve: {
        alias: {},
      },
    };

    const other: RsbuildConfig = {};

    const res = mergeRsbuildConfig(obj, other);

    if (!res.source?.entry) {
      res.source ||= {};
      res.source.entry = {
        index: './index',
      };
    }

    expect(res).toEqual({
      resolve: {
        alias: {},
      },
      source: {
        entry: {
          index: './index',
        },
      },
    });

    expect(obj).toEqual({
      resolve: {
        alias: {},
      },
    });
  });

  it('should not modify the original object when a merged single config is modified', () => {
    const obj: RsbuildConfig = {
      source: {
        entry: {
          index: './src/index.ts',
        },
      },
    };

    const res = mergeRsbuildConfig(obj);

    res.source!.entry!.index = './src/main.ts';

    expect(res).toEqual({
      source: {
        entry: {
          index: './src/main.ts',
        },
      },
    });
    expect(obj).toEqual({
      source: {
        entry: {
          index: './src/index.ts',
        },
      },
    });
  });

  it('should preserve rule order when merging proxy maps and arrays', () => {
    const target = 'http://localhost:3000';
    const map = { '/api': target, '/auth': { target, changeOrigin: false } };
    const rules = [{ pathFilter: '/assets', target }];
    const fromMap = [
      { pathFilter: '/api', target },
      { pathFilter: '/auth', target, changeOrigin: false },
    ];
    const a: RsbuildConfig = { server: { proxy: map } };
    const b: RsbuildConfig = { server: { proxy: rules } };

    expect(mergeRsbuildConfig(a, b).server?.proxy).toEqual([
      ...fromMap,
      ...rules,
    ]);
    expect(mergeRsbuildConfig(b, a).server?.proxy).toEqual([
      ...rules,
      ...fromMap,
    ]);
  });

  test('should merge server.open correctly', () => {
    expect(
      mergeRsbuildConfig(
        {
          server: {
            open: ['http://localhost:3000'],
          },
        },
        {
          server: {
            open: false,
          },
        },
      ),
    ).toEqual({
      server: {
        open: false,
      },
    });
  });

  test('should merge tools.htmlPlugin correctly', () => {
    expect(
      mergeRsbuildConfig(
        {
          tools: {
            htmlPlugin: {},
          },
        },
        {
          tools: {
            htmlPlugin: false,
          },
        },
      ),
    ).toEqual({
      tools: {
        htmlPlugin: false,
      },
    });

    expect(
      mergeRsbuildConfig(
        {
          tools: {
            htmlPlugin: false,
          },
        },
        {
          tools: {
            htmlPlugin: {},
          },
        },
      ),
    ).toEqual({
      tools: {
        htmlPlugin: {},
      },
    });
  });

  it('should merge SWC plugins as expected', () => {
    expect(
      mergeRsbuildConfig(
        {
          tools: {
            swc: {
              jsc: {
                experimental: {
                  plugins: [['@swc/plugin-foo', {}]],
                },
              },
            },
          },
        },
        {
          tools: {
            swc: {
              jsc: {
                experimental: {
                  plugins: [['@swc/plugin-bar', {}]],
                },
              },
            },
          },
        },
      ),
    ).toEqual({
      tools: {
        swc: {
          jsc: {
            experimental: {
              plugins: [
                ['@swc/plugin-foo', {}],
                ['@swc/plugin-bar', {}],
              ],
            },
          },
        },
      },
    });
  });

  it('should merge dev.writeToDisk correctly', () => {
    const fn1 = () => false;
    const fn2 = () => true;
    expect(
      mergeRsbuildConfig(
        {
          dev: {
            writeToDisk: fn1,
          },
        },
        {
          dev: {
            writeToDisk: fn2,
          },
        },
      ),
    ).toEqual({
      dev: {
        writeToDisk: fn2,
      },
    });
  });

  it('should prefer the later dev.cliShortcuts.custom callback', () => {
    const custom = () => [];
    const config = mergeRsbuildConfig(
      { dev: { cliShortcuts: { custom: () => [] } } },
      { dev: { cliShortcuts: { custom } } },
    );
    expect(config.dev.cliShortcuts.custom).toBe(custom);
  });

  it('should merge dev.client.overlay.errors correctly', () => {
    const fn1 = () => false;
    const fn2 = () => true;
    expect(
      mergeRsbuildConfig(
        {
          dev: {
            client: {
              overlay: {
                errors: fn1,
              },
            },
          },
        },
        {
          dev: {
            client: {
              overlay: {
                errors: fn2,
              },
            },
          },
        },
      ),
    ).toEqual({
      dev: {
        client: {
          overlay: {
            errors: fn2,
          },
        },
      },
    });
  });

  it('should override single callback options correctly', () => {
    const filter1 = () => false;
    const filter2 = () => true;

    expect(
      mergeRsbuildConfig(
        { server: { compress: { filter: filter1 } } },
        { server: { compress: { filter: filter2 } } },
      ),
    ).toEqual({
      server: {
        compress: {
          filter: filter2,
        },
      },
    });
  });

  it('should override server.cors.origin when merging configs', () => {
    const originFn = (
      _origin: string | undefined,
      callback: (err: Error | null, origin?: boolean) => void,
    ) => {
      callback(null, true);
    };

    expect(
      mergeRsbuildConfig<RsbuildConfig>(
        { server: { cors: { origin: defaultAllowedOrigins } } },
        { server: { cors: { origin: originFn } } },
      ),
    ).toEqual({
      server: {
        cors: {
          origin: originFn,
        },
      },
    });

    expect(
      mergeRsbuildConfig<RsbuildConfig>(
        { server: { cors: { origin: defaultAllowedOrigins } } },
        { server: { cors: { origin: ['https://example.com'] } } },
      ),
    ).toEqual({
      server: {
        cors: {
          origin: ['https://example.com'],
        },
      },
    });

    expect(
      mergeRsbuildConfig<RsbuildConfig>(
        { server: { cors: { origin: defaultAllowedOrigins } } },
        { server: { cors: { credentials: true } } },
      ),
    ).toEqual({
      server: {
        cors: {
          origin: defaultAllowedOrigins,
          credentials: true,
        },
      },
    });
  });

  it('should let a callback override splitChunks.chunks', () => {
    const chunks = () => true;
    const config = mergeRsbuildConfig<RsbuildConfig>(
      { splitChunks: { chunks: 'initial' } },
      { splitChunks: { chunks } },
    );
    expect(config.splitChunks).toEqual({ chunks });
  });

  it('should merge Rspack plugins as expected', () => {
    class A {
      a = 1;

      apply() {
        return this.a;
      }
    }

    const pluginA = new A();

    const mergedConfig = mergeRsbuildConfig(
      {
        tools: {
          rspack: {
            plugins: [pluginA],
          },
        },
      },
      {},
    );

    expect(mergedConfig).toEqual({
      tools: {
        rspack: {
          plugins: [pluginA],
        },
      },
    });

    expect(mergedConfig.tools?.rspack.plugins[0] instanceof A).toBeTruthy();
  });

  test('should merge overrideBrowserslist in environments as expected', () => {
    expect(
      mergeRsbuildConfig(
        {
          output: {
            overrideBrowserslist: ['chrome 50'],
          },
          environments: {
            web: {
              output: {
                overrideBrowserslist: ['edge 10'],
              },
            },
            node: {
              output: {
                overrideBrowserslist: ['node 14'],
              },
            },
          },
        },
        {
          output: {
            overrideBrowserslist: ['chrome 100'],
          },
        },
        {
          environments: {
            web: {
              output: {
                overrideBrowserslist: ['edge 11'],
              },
            },
            node: {
              output: {
                overrideBrowserslist: ['node 16'],
              },
            },
          },
        },
      ),
    ).toEqual({
      output: {
        overrideBrowserslist: ['chrome 100'],
      },
      environments: {
        web: {
          output: {
            overrideBrowserslist: ['edge 11'],
          },
        },
        node: {
          output: {
            overrideBrowserslist: ['node 16'],
          },
        },
      },
    });
  });

  test('should merge output.filename.js as expected', () => {
    const fn = () => 'custom-output2.js';
    expect(
      mergeRsbuildConfig(
        {
          output: {
            filename: {
              js: 'custom-output.js',
            },
          },
        },
        {
          output: {
            filename: {
              js: fn,
            },
          },
        },
      ),
    ).toEqual({
      output: {
        filename: {
          js: fn,
        },
      },
    });
  });

  test('should override output.filename.js in environments', () => {
    const fn1 = () => 'custom-output1.js';
    const fn2 = () => 'custom-output2.js';
    expect(
      mergeRsbuildConfig(
        {
          environments: {
            web: {
              output: {
                filename: {
                  js: fn1,
                },
              },
            },
          },
        },
        {
          environments: {
            web: {
              output: {
                filename: {
                  js: fn2,
                },
              },
            },
          },
        },
      ),
    ).toEqual({
      environments: {
        web: {
          output: {
            filename: {
              js: fn2,
            },
          },
        },
      },
    });
  });

  test('should let a callback override output.cssModules.mode', () => {
    const mode = () => 'global' as const;
    const config = mergeRsbuildConfig<RsbuildConfig>(
      { output: { cssModules: { mode: 'local' } } },
      { output: { cssModules: { mode } } },
    );
    expect(config.output?.cssModules?.mode).toBe(mode);
  });

  test('should merge output.copy as expected', () => {
    expect(
      mergeRsbuildConfig(
        {
          output: {
            copy: [
              {
                from: 'src/static',
                to: 'static',
              },
            ],
          },
        },
        {
          output: {
            copy: {
              patterns: [
                {
                  from: 'src/static2',
                  to: 'static2',
                },
              ],
            },
          },
        },
      ),
    ).toEqual({
      output: {
        copy: {
          patterns: [
            {
              from: 'src/static',
              to: 'static',
            },
            {
              from: 'src/static2',
              to: 'static2',
            },
          ],
        },
      },
    });
  });

  test('should preserve the filename hash format when overriding enable', () => {
    const config = mergeRsbuildConfig<RsbuildConfig>(
      { output: { filenameHash: 'contenthash:16' } },
      { output: { filenameHash: { enable: 'always' } } },
    );
    expect(config.output?.filenameHash).toEqual({
      enable: 'always',
      format: 'contenthash:16',
    });
  });

  test('should preserve the manifest filename when merging manifest options', () => {
    const config = mergeRsbuildConfig<RsbuildConfig>(
      { output: { manifest: 'assets.json' } },
      { output: { manifest: { prefix: false } } },
    );
    expect(config.output?.manifest).toEqual({
      filename: 'assets.json',
      prefix: false,
    });
  });

  test('should merge output.distPath as expected', () => {
    expect(
      mergeRsbuildConfig(
        {
          output: {
            distPath: {
              root: 'custom-dist1',
              js: 'custom-js',
            },
          },
        },
        {
          output: {
            distPath: 'custom-dist2',
          },
        },
      ),
    ).toEqual({
      output: {
        distPath: {
          root: 'custom-dist2',
          js: 'custom-js',
        },
      },
    });
  });

  test('should merge output.copy and output.distPath in environments', () => {
    expect(
      mergeRsbuildConfig(
        {
          environments: {
            web: {
              output: {
                copy: [{ from: 'src/static' }],
                distPath: 'dist-web',
              },
            },
          },
        },
        {
          environments: {
            web: {
              output: {
                copy: { patterns: [{ from: 'src/static2' }] },
                distPath: { js: 'scripts' },
              },
            },
          },
        },
      ),
    ).toEqual({
      environments: {
        web: {
          output: {
            copy: {
              patterns: [{ from: 'src/static' }, { from: 'src/static2' }],
            },
            distPath: {
              root: 'dist-web',
              js: 'scripts',
            },
          },
        },
      },
    });
  });

  it('should accept `undefined` value', () => {
    const config: RsbuildConfig = {
      source: {
        entry: {
          index: 'src/index.ts',
        },
      },
    };

    expect(mergeRsbuildConfig(config, undefined)).toEqual(config);
    expect(mergeRsbuildConfig(undefined, config)).toEqual(config);
    expect(
      mergeRsbuildConfig(undefined, config, {
        source: {
          entry: {
            index2: 'src/index2.ts',
          },
        },
      }),
    ).toEqual({
      source: {
        entry: {
          index: 'src/index.ts',
          index2: 'src/index2.ts',
        },
      },
    });
    expect(mergeRsbuildConfig(undefined, undefined, undefined)).toEqual({});
  });
});
