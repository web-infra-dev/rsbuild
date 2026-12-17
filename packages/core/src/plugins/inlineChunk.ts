import { isRegExp } from 'node:util/types';
import { CSS_REGEX, JS_REGEX } from '../constants';
import { isFunction } from '../helpers';
import { getPublicPathFromCompiler } from '../helpers/compiler';
import type {
  HtmlBasicTag,
  InlineChunkTest,
  NormalizedEnvironmentConfig,
  RsbuildPlugin,
  Rspack,
} from '../types';

type AssetType = 'js' | 'css';
// Map each inlined asset name to whether its source map should be kept.
type InlinedAssets = Map<string, boolean>;

function getSourceMapURLStart(
  source: string,
  type: AssetType,
): number | undefined {
  let end = source.length;

  while (end > 0) {
    while (end > 0 && /\s/.test(source[end - 1])) {
      end--;
    }
    if (end === 0) {
      return;
    }

    let start: number;
    let body: string;

    if (end >= 4 && source.endsWith('*/', end)) {
      start = source.lastIndexOf('/*', end - 4);
      if (start < 0 || source.indexOf('*/', start + 2) !== end - 2) {
        return;
      }
      body = source.slice(start + 2, end - 2);
    } else if (type === 'js') {
      start = source.lastIndexOf('\n', end - 1) + 1;
      while (start < end && (source[start] === ' ' || source[start] === '\t')) {
        start++;
      }
      if (!source.startsWith('//', start)) {
        return;
      }
      body = source.slice(start + 2, end);
    } else {
      return;
    }

    const match = /^[@#][ \t]*sourceMappingURL=(\S*?)[ \t]*$/u.exec(body);
    if (match) {
      return match[1] ? source.indexOf('=', start) + 1 : undefined;
    }

    end = start;
  }
}

function getSourceMapMode(
  compilation: Rspack.Compilation,
  name: string,
  type: AssetType,
) {
  const { devtool } = compilation.options;
  if (!devtool) {
    // A separate SourceMapDevToolPlugin can emit CSS maps when devtool is disabled.
    return type === 'css' && compilation.getAsset(name)?.info.related?.sourceMap
      ? 'rebase'
      : 'none';
  }

  // Rspack uses the last matching entry and ignores eval devtools for CSS.
  const value = Array.isArray(devtool)
    ? devtool.findLast(({ type: target, use }) =>
        type === 'js'
          ? target !== 'css'
          : target !== 'javascript' && (!use || !use.startsWith('eval')),
      )?.use
    : devtool;

  if (!value || value.startsWith('inline') || value.startsWith('eval')) {
    return 'none';
  }
  if (value.startsWith('hidden')) {
    // Historically only hidden-source-map drops its map when inlined.
    return value === 'hidden-source-map' ? 'none' : 'preserve';
  }
  return 'rebase';
}

export function inlineAsset({
  source,
  compilation,
  publicPath,
  type,
  assetName,
  inlinedAssets,
}: {
  source: string;
  compilation: Rspack.Compilation;
  publicPath: string;
  type: AssetType;
  assetName: string;
  inlinedAssets: InlinedAssets;
}): string {
  const mode = getSourceMapMode(compilation, assetName, type);
  inlinedAssets.set(assetName, mode !== 'none');

  if (mode !== 'rebase') {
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

  const prefix =
    publicPath + assetName.slice(0, assetName.lastIndexOf('/') + 1);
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
    const inlineAssetsByEnvironment = new Map<string, InlinedAssets>();

    const getInlinedAssets = (name: string) => {
      let assets = inlineAssetsByEnvironment.get(name);
      if (!assets) {
        assets = new Map();
        inlineAssetsByEnvironment.set(name, assets);
      }
      return assets;
    };

    const getInlinedScriptTag = (
      publicPath: string,
      tag: HtmlBasicTag,
      compilation: Rspack.Compilation,
      inlinedAssets: InlinedAssets,
      scriptTests: InlineChunkTest[],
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

      return {
        tag: 'script',
        children: inlineAsset({
          source: asset.source().toString(),
          compilation,
          publicPath,
          type: 'js',
          assetName: scriptName,
          inlinedAssets,
        }),
        attrs: otherAttrs,
      };
    };

    const getInlinedCSSTag = (
      publicPath: string,
      tag: HtmlBasicTag,
      compilation: Rspack.Compilation,
      inlinedAssets: InlinedAssets,
      styleTests: InlineChunkTest[],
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

      return {
        tag: 'style',
        children: inlineAsset({
          source: asset.source().toString(),
          compilation,
          publicPath,
          type: 'css',
          assetName: linkName,
          inlinedAssets,
        }),
      };
    };

    const getInlinedTag = (
      publicPath: string,
      tag: HtmlBasicTag,
      compilation: Rspack.Compilation,
      inlinedAssets: InlinedAssets,
      scriptTests: InlineChunkTest[],
      styleTests: InlineChunkTest[],
    ) => {
      if (tag.tag === 'script') {
        return getInlinedScriptTag(
          publicPath,
          tag,
          compilation,
          inlinedAssets,
          scriptTests,
        );
      }
      if (tag.tag === 'link' && tag.attrs && tag.attrs.rel === 'stylesheet') {
        return getInlinedCSSTag(
          publicPath,
          tag,
          compilation,
          inlinedAssets,
          styleTests,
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
      ({ compilation, environment }) => {
        const inlinedAssets = inlineAssetsByEnvironment.get(environment.name);
        if (!inlinedAssets || inlinedAssets.size === 0) {
          return;
        }

        for (const [name, preserveMap] of inlinedAssets) {
          if (preserveMap) {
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

        const { scriptTests, styleTests } = getInlineTests(config);

        if (!scriptTests.length && !styleTests.length) {
          return { headTags, bodyTags };
        }

        const inlinedAssets = getInlinedAssets(environment.name);
        const publicPath = getPublicPathFromCompiler(compiler);

        const updateTag = (tag: HtmlBasicTag) =>
          getInlinedTag(
            publicPath,
            tag,
            compilation,
            inlinedAssets,
            scriptTests,
            styleTests,
          );

        return {
          headTags: headTags.map(updateTag),
          bodyTags: bodyTags.map(updateTag),
        };
      },
    );
  },
});
