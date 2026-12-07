import { isRegExp } from 'node:util/types';
import { CSS_REGEX, JS_REGEX } from '../constants';
import { isFunction } from '../helpers';
import { getPublicPathFromCompiler } from '../helpers/compiler';
import { addTrailingSlash, ensureAssetPrefix } from '../helpers/url';
import type {
  HtmlBasicTag,
  InlineChunkTest,
  NormalizedEnvironmentConfig,
  RsbuildPlugin,
  Rspack,
} from '../types';

const SOURCE_MAP_COMMENT = /^[@#]\s*sourceMappingURL=(\S*?)\s*$/u;
const LINE_BREAK = /[\r\n\u2028\u2029]/u;

function getSourceMapURLStart(source: string, type: 'js' | 'css') {
  let tail = source.trimEnd();
  while (tail) {
    let start: number;
    let body: string;
    if (tail.endsWith('*/')) {
      start = tail.lastIndexOf('/*', tail.length - 4);
      if (start < 0 || tail.indexOf('*/', start + 2) !== tail.length - 2) {
        return;
      }
      // An earlier unclosed opener could make this marker part of another comment.
      const previous = start > 0 ? tail.lastIndexOf('/*', start - 1) : -1;
      if (previous >= 0 && tail.indexOf('*/', previous + 2) + 2 > start) {
        return;
      }
      body = tail.slice(start + 2, -2);
      if (type === 'js') {
        // Only skip standalone footers that cannot close a JS string or template.
        const before = tail.slice(0, start);
        const rest = before.trimEnd();
        if (
          /["'`]/u.test(body) ||
          (rest && !LINE_BREAK.test(before.slice(rest.length)))
        ) {
          return;
        }
        tail = rest;
        continue;
      }
    } else if (type === 'js') {
      start = tail.length;
      while (start > 0 && !LINE_BREAK.test(tail[start - 1])) {
        start--;
      }
      const line = tail.slice(start).trimStart();
      if (!line.startsWith('//') || /["'`]|\*\//u.test(line)) {
        return;
      }
      start = tail.length - line.length;
      body = line.slice(2);
    } else {
      return;
    }

    const match = SOURCE_MAP_COMMENT.exec(body);
    if (match) {
      return match[1] ? tail.indexOf('=', start) + 1 : undefined;
    }
    tail = tail.slice(0, start).trimEnd();
  }
}

/**
 * If we inlined the chunk to HTML, we should update the value of sourceMappingURL,
 * because the relative path of source code has been changed.
 */
function updateSourceMappingURL({
  source,
  compilation,
  publicPath,
  type,
  config,
}: {
  source: string;
  compilation: Rspack.Compilation;
  publicPath: string;
  type: 'js' | 'css';
  config: NormalizedEnvironmentConfig;
}) {
  const { devtool } = compilation.options;

  if (
    !devtool ||
    devtool.includes('inline') ||
    source.lastIndexOf('sourceMappingURL=') === -1
  ) {
    return source;
  }

  const start = getSourceMapURLStart(source, type);
  if (start === undefined) {
    return source;
  }
  const suffix = source.slice(start);
  // Only relative URLs need rebasing when their containing asset changes.
  if (/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(suffix)) {
    return source;
  }
  const prefix = addTrailingSlash(
    ensureAssetPrefix(config.output.distPath[type] || '', publicPath),
  );
  return source.slice(0, start) + prefix + suffix;
}

function getMatchedAsset(
  name: string,
  assets: Rspack.Compilation['assets'],
  tests: InlineChunkTest[],
) {
  let asset: Rspack.sources.Source | undefined;
  for (const test of tests) {
    if (isFunction(test)) {
      asset ??= assets[name];
      if (asset && test({ name, size: asset.size() })) {
        return asset;
      }
    } else if (test.test(name)) {
      // Accessing an asset retrieves its Source through the Rust-JS bridge,
      // so defer the lookup until the filename matches.
      return asset ?? assets[name];
    }
  }
}

export function getInlineTests(config: NormalizedEnvironmentConfig): {
  scriptTests: InlineChunkTest[];
  styleTests: InlineChunkTest[];
} {
  const isProd = config.mode === 'production';
  const { inlineStyles, inlineScripts } = config.output;
  const scriptTests: InlineChunkTest[] = [];
  const styleTests: InlineChunkTest[] = [];

  if (inlineScripts) {
    if (inlineScripts === true) {
      if (isProd) {
        scriptTests.push(JS_REGEX);
      }
    } else if (isRegExp(inlineScripts) || isFunction(inlineScripts)) {
      if (isProd) {
        scriptTests.push(inlineScripts);
      }
    } else {
      const enabled =
        inlineScripts.enable === 'auto' ? isProd : inlineScripts.enable;
      if (enabled) {
        scriptTests.push(inlineScripts.test);
      }
    }
  }

  if (inlineStyles) {
    if (inlineStyles === true) {
      if (isProd) {
        styleTests.push(CSS_REGEX);
      }
    } else if (isRegExp(inlineStyles) || isFunction(inlineStyles)) {
      if (isProd) {
        styleTests.push(inlineStyles);
      }
    } else {
      const enable =
        inlineStyles.enable === 'auto' ? isProd : inlineStyles.enable;
      if (enable) {
        styleTests.push(inlineStyles.test);
      }
    }
  }

  return { scriptTests, styleTests };
}

export const pluginInlineChunk = (): RsbuildPlugin => ({
  name: 'rsbuild:inline-chunk',

  setup(api) {
    const inlineAssetsByEnvironment = new Map<string, Set<string>>();

    const getInlinedAssetsSet = (name: string) => {
      let set = inlineAssetsByEnvironment.get(name);
      if (!set) {
        set = new Set<string>();
        inlineAssetsByEnvironment.set(name, set);
      }
      return set;
    };

    const getInlinedScriptTag = (
      publicPath: string,
      tag: HtmlBasicTag,
      compilation: Rspack.Compilation,
      inlinedAssets: Set<string>,
      scriptTests: InlineChunkTest[],
      config: NormalizedEnvironmentConfig,
    ) => {
      const { assets } = compilation;

      // No need to inline scripts with src attribute
      if (!(tag.attrs?.src && typeof tag.attrs.src === 'string')) {
        return tag;
      }

      const { src, ...otherAttrs } = tag.attrs;
      const scriptName = publicPath ? src.replace(publicPath, '') : src;

      const asset = getMatchedAsset(scriptName, assets, scriptTests);
      if (!asset) {
        return tag;
      }

      const source = asset.source().toString();
      const ret: HtmlBasicTag = {
        tag: 'script',
        children: updateSourceMappingURL({
          source,
          compilation,
          publicPath,
          type: 'js',
          config,
        }),
        attrs: {
          ...otherAttrs,
        },
      };

      // mark asset has already been inlined
      inlinedAssets.add(scriptName);

      return ret;
    };

    const getInlinedCSSTag = (
      publicPath: string,
      tag: HtmlBasicTag,
      compilation: Rspack.Compilation,
      inlinedAssets: Set<string>,
      styleTests: InlineChunkTest[],
      config: NormalizedEnvironmentConfig,
    ) => {
      const { assets } = compilation;

      // No need to inline styles with href attribute
      if (!(tag.attrs?.href && typeof tag.attrs.href === 'string')) {
        return tag;
      }

      const linkName = publicPath
        ? tag.attrs.href.replace(publicPath, '')
        : tag.attrs.href;

      const asset = getMatchedAsset(linkName, assets, styleTests);
      if (!asset) {
        return tag;
      }

      const source = asset.source().toString();
      const ret: HtmlBasicTag = {
        tag: 'style',
        children: updateSourceMappingURL({
          source,
          compilation,
          publicPath,
          type: 'css',
          config,
        }),
      };

      // mark asset has already been inlined
      inlinedAssets.add(linkName);

      return ret;
    };

    const getInlinedTag = (
      publicPath: string,
      tag: HtmlBasicTag,
      compilation: Rspack.Compilation,
      inlinedAssets: Set<string>,
      scriptTests: InlineChunkTest[],
      styleTests: InlineChunkTest[],
      config: NormalizedEnvironmentConfig,
    ) => {
      if (tag.tag === 'script') {
        return getInlinedScriptTag(
          publicPath,
          tag,
          compilation,
          inlinedAssets,
          scriptTests,
          config,
        );
      }
      if (tag.tag === 'link' && tag.attrs && tag.attrs.rel === 'stylesheet') {
        return getInlinedCSSTag(
          publicPath,
          tag,
          compilation,
          inlinedAssets,
          styleTests,
          config,
        );
      }
      return tag;
    };

    api.processAssets(
      {
        /**
         * Remove marked inline assets in summarize stage,
         * which should be later than the emitting of html-rspack-plugin
         */
        stage: 'summarize',
      },
      ({ compiler, compilation, environment }) => {
        const inlinedAssets = inlineAssetsByEnvironment.get(environment.name);
        if (!inlinedAssets || inlinedAssets.size === 0) {
          return;
        }

        const { devtool } = compiler.options;

        const hasSourceMap =
          devtool !== 'hidden-source-map' && devtool !== false;
        for (const name of inlinedAssets) {
          if (hasSourceMap) {
            const asset = compilation.assets[name];
            if (!asset) {
              continue;
            }
            // Preserve source maps of inlined assets. Setting `related.sourceMap` to `null` prevents
            // `deleteAsset` from removing the source map file.
            compilation.updateAsset(name, asset, {
              related: { sourceMap: null },
            });
          } else {
            // Check existence without retrieving the Source through the Rust-JS bridge.
            if (!(name in compilation.assets)) {
              continue;
            }
          }
          compilation.deleteAsset(name);
        }

        inlinedAssets.clear();
      },
    );

    api.modifyHTMLTags(
      ({ headTags, bodyTags }, { compiler, compilation, environment }) => {
        const { htmlPaths, config } = environment;

        if (Object.keys(htmlPaths).length === 0) {
          return { headTags, bodyTags };
        }

        const inlinedAssets = getInlinedAssetsSet(environment.name);

        const { scriptTests, styleTests } = getInlineTests(config);

        if (!scriptTests.length && !styleTests.length) {
          return { headTags, bodyTags };
        }

        const publicPath = getPublicPathFromCompiler(compiler);

        const updateTag = (tag: HtmlBasicTag) =>
          getInlinedTag(
            publicPath,
            tag,
            compilation,
            inlinedAssets,
            scriptTests,
            styleTests,
            environment.config,
          );

        return {
          headTags: headTags.map(updateTag),
          bodyTags: bodyTags.map(updateTag),
        };
      },
    );
  },
});
