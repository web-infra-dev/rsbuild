import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Rspack } from '@rsbuild/core';
import type { Config } from '@svgr/core';
import svgrLoader from '../src/loader';

const SIMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z" /></svg>';

const createLoaderContext = ({
  resourcePath,
  options = {},
  fileContents = SIMPLE_SVG,
}: {
  resourcePath: string;
  options?: Config;
  fileContents?: string;
}) => {
  const dependencies: string[] = [];

  const context = {
    resourcePath,
    cacheable: () => {},
    getOptions: () => options,
    addDependency: (file: string) => {
      dependencies.push(file);
    },
    fs: {
      readFile: (
        _filePath: string,
        callback: (err: Error | null, data?: Buffer) => void,
      ) => {
        callback(null, Buffer.from(fileContents));
      },
    },
  } as unknown as Rspack.LoaderContext<Config>;

  return { context, dependencies };
};

describe('svgr loader', () => {
  const tempDirs: string[] = [];

  const createTempDir = () => {
    const dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'rsbuild-svgr-loader-')),
    );
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('should register resourcePath as dependency when previousExport exists', async () => {
    const tempDir = createTempDir();
    const resourcePath = path.join(tempDir, 'icon.svg');
    const { context, dependencies } = createLoaderContext({
      resourcePath,
      options: { exportType: 'named', runtimeConfig: false },
    });

    const result = await svgrLoader.call(
      context,
      'export default "/static/svg/icon.svg";',
      undefined,
      undefined,
    );

    expect(dependencies).toEqual([resourcePath]);
    expect(result).toContain('export default "/static/svg/icon.svg"');
    expect(result).toContain('ReactComponent');
  });

  it('should register resourcePath as dependency for CommonJS previousExport', async () => {
    const tempDir = createTempDir();
    const resourcePath = path.join(tempDir, 'icon.svg');
    const { context, dependencies } = createLoaderContext({
      resourcePath,
      options: { exportType: 'named', runtimeConfig: false },
    });

    const result = await svgrLoader.call(
      context,
      'module.exports = "/static/svg/icon.svg";',
      undefined,
      undefined,
    );

    expect(dependencies).toEqual([resourcePath]);
    expect(result).toContain('export default "/static/svg/icon.svg"');
    expect(result).toContain('ReactComponent');
  });

  it('should register resolved svgr.config.cjs file as dependency', async () => {
    const tempDir = createTempDir();
    const configPath = path.join(tempDir, 'svgr.config.cjs');
    fs.writeFileSync(configPath, 'module.exports = { icon: true };\n');
    const resourcePath = path.join(tempDir, 'icon.svg');

    const { context, dependencies } = createLoaderContext({
      resourcePath,
      options: { exportType: 'default' },
    });

    const result = await svgrLoader.call(
      context,
      SIMPLE_SVG,
      undefined,
      undefined,
    );

    expect(dependencies).toEqual([configPath]);
    expect(result).toContain('width="1em"');
  });

  it('should register explicit options.configFile as dependency', async () => {
    const tempDir = createTempDir();
    const configPath = path.join(tempDir, 'custom.config.json');
    fs.writeFileSync(configPath, JSON.stringify({ icon: '2em' }));
    const resourcePath = path.join(tempDir, 'icon.svg');

    const { context, dependencies } = createLoaderContext({
      resourcePath,
      options: { exportType: 'default', configFile: configPath },
    });

    const result = await svgrLoader.call(
      context,
      SIMPLE_SVG,
      undefined,
      undefined,
    );

    expect(dependencies).toEqual([path.resolve(configPath)]);
    expect(result).toContain('width="2em"');
  });

  it('should not register config file dependency when runtimeConfig is false', async () => {
    const tempDir = createTempDir();
    const configPath = path.join(tempDir, 'svgr.config.cjs');
    fs.writeFileSync(configPath, 'module.exports = { icon: true };\n');
    const resourcePath = path.join(tempDir, 'icon.svg');

    const { context, dependencies } = createLoaderContext({
      resourcePath,
      options: { exportType: 'default', runtimeConfig: false },
    });

    const result = await svgrLoader.call(
      context,
      SIMPLE_SVG,
      undefined,
      undefined,
    );

    expect(dependencies).toEqual([]);
    expect(result).not.toContain('width="1em"');
  });
});
