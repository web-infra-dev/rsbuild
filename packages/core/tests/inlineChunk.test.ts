import { updateSourceMappingURL } from '../src/plugins/inlineChunk';
import type { NormalizedEnvironmentConfig, Rspack } from '../src/types';

const createOptions = (
  source: string,
  type: 'js' | 'css',
  devtool: Rspack.Configuration['devtool'] = 'source-map',
) => ({
  source,
  type,
  publicPath: 'https://example.com/base/',
  compilation: {
    options: { devtool },
  } as Rspack.Compilation,
  config: {
    output: {
      distPath: {
        js: 'static/js',
        css: 'static/css',
      },
    },
  } as NormalizedEnvironmentConfig,
});

describe('updateSourceMappingURL', () => {
  it('should rebase trailing JS annotations and preserve literals', () => {
    const source = [
      `const marker = '# sourceMappingURL=literal';`,
      `const glob = 'assets/*';`,
      '//# sourceMappingURL=index.js.map',
      `// Don't edit this generated file`,
      `/* Copyright "Rsbuild"\n//# sourceMappingURL=footer-literal\n*/`,
    ].join('\n');

    expect(updateSourceMappingURL(createOptions(source, 'js'))).toBe(
      [
        `const marker = '# sourceMappingURL=literal';`,
        `const glob = 'assets/*';`,
        '//# sourceMappingURL=https://example.com/base/static/js/index.js.map',
        `// Don't edit this generated file`,
        `/* Copyright "Rsbuild"\n//# sourceMappingURL=footer-literal\n*/`,
      ].join('\n'),
    );
  });

  it('should rebase JS block-comment and legacy @ annotations', () => {
    expect(
      updateSourceMappingURL(
        createOptions(
          'console.log(1);\n/*# sourceMappingURL=index.js.map */',
          'js',
        ),
      ),
    ).toBe(
      'console.log(1);\n/*# sourceMappingURL=https://example.com/base/static/js/index.js.map */',
    );

    expect(
      updateSourceMappingURL(
        createOptions(
          'console.log(1);\n//@ sourceMappingURL=index.js.map\n',
          'js',
        ),
      ),
    ).toBe(
      'console.log(1);\n//@ sourceMappingURL=https://example.com/base/static/js/index.js.map\n',
    );
  });

  it('should rebase trailing CSS annotations including strings with comment openers', () => {
    const source = [
      `body { --marker: '# sourceMappingURL=literal'; --open: '/*'; }`,
      '/*# sourceMappingURL=index.css.map*/',
    ].join('\n');

    expect(updateSourceMappingURL(createOptions(source, 'css'))).toBe(
      [
        `body { --marker: '# sourceMappingURL=literal'; --open: '/*'; }`,
        '/*# sourceMappingURL=https://example.com/base/static/css/index.css.map*/',
      ].join('\n'),
    );
  });

  it('should only rebase the last trailing annotation', () => {
    const source = [
      '//# sourceMappingURL=first.js.map',
      '//# sourceMappingURL=second.js.map',
    ].join('\n');

    expect(updateSourceMappingURL(createOptions(source, 'js'))).toBe(
      [
        '//# sourceMappingURL=first.js.map',
        '//# sourceMappingURL=https://example.com/base/static/js/second.js.map',
      ].join('\n'),
    );
  });

  it.each([
    'console.log(1);\n//# sourceMappingURL=https://cdn.example.com/index.js.map',
    'console.log(1);\n//# sourceMappingURL=//cdn.example.com/index.js.map',
    'console.log(1);\n//# sourceMappingURL=/static/js/index.js.map',
    'console.log(1);\n//# sourceMappingURL=data:application/json;base64,e30=',
    'console.log(1);\n//# sourceMappingURL=',
    `const marker = '# sourceMappingURL=literal';`,
  ])(
    'should leave non-relative or non-annotation source unchanged: %s',
    (source) => {
      expect(updateSourceMappingURL(createOptions(source, 'js'))).toBe(source);
    },
  );

  it.each<Rspack.Configuration['devtool']>([
    false,
    'inline-source-map',
    'hidden-source-map',
  ])('should skip rebasing when devtool is %s', (devtool) => {
    const source = 'console.log(1);\n//# sourceMappingURL=index.js.map';
    expect(updateSourceMappingURL(createOptions(source, 'js', devtool))).toBe(
      source,
    );
  });
});
