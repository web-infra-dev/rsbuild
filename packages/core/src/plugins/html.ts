import fs from 'node:fs';
import path, { isAbsolute } from 'node:path';
import type { EntryDescription } from '@rspack/core';
import {
  reduceConfigsWithMergedContext,
  reduceConfigsWithContext,
} from 'reduce-configs';
import { castArray, color, isPlainObject } from '../helpers';
import { findExists, pathExists } from '../helpers/fs';
import { ensureCharsetWithinFirstBytes } from '../helpers/html';
import { getPublicPathFromChain } from '../helpers/url';
import {
  entryNameSymbol,
  type HtmlExtraData,
  RsbuildHtmlPlugin,
  type TagConfig,
} from '../rspack-plugins/RsbuildHtmlPlugin';
import type {
  HtmlConfig,
  HtmlRspackPlugin,
  InternalContext,
  NormalizedEnvironmentConfig,
  RsbuildPlugin,
} from '../types';

function getTitle(entryName: string, config: NormalizedEnvironmentConfig) {
  return reduceConfigsWithMergedContext({
    initial: '',
    config: config.html.title,
    ctx: { entryName },
  });
}

function getInject(entryName: string, config: NormalizedEnvironmentConfig) {
  return reduceConfigsWithMergedContext({
    initial: 'head',
    config: config.html.inject,
    ctx: { entryName },
  });
}

const getDefaultTemplateContent = (mountId: string) =>
  `<!DOCTYPE html><html><head></head><body><div id="${mountId}"></div></body></html>`;

const existTemplatePath = new Set<string>();

export async function getTemplate(
  entryName: string,
  config: NormalizedEnvironmentConfig,
  rootPath: string,
): Promise<{ templatePath?: string; templateContent?: string }> {
  const templatePath = await reduceConfigsWithMergedContext({
    initial: '',
    config: config.html.template,
    ctx: { entryName },
  });

  if (!templatePath) {
    return {};
  }

  const absolutePath = isAbsolute(templatePath)
    ? templatePath
    : path.join(rootPath, templatePath);

  if (!existTemplatePath.has(absolutePath)) {
    // Check if custom template exists
    if (!(await pathExists(absolutePath))) {
      throw new Error(
        `${color.dim('[rsbuild:html]')} Failed to resolve HTML template, check if the file exists: ${color.yellow(
          absolutePath,
        )}`,
      );
    }

    existTemplatePath.add(absolutePath);
  }

  const templateContent = await fs.promises.readFile(absolutePath, 'utf-8');
  return {
    templatePath: absolutePath,
    templateContent,
  };
}

function getFavicon(
  entryName: string,
  config: {
    html: HtmlConfig;
  },
) {
  return reduceConfigsWithMergedContext({
    initial: '',
    config: config.html.favicon,
    ctx: { entryName },
  });
}

function getTemplateParameters(
  entryName: string,
  config: NormalizedEnvironmentConfig,
  assetPrefix: string,
): HtmlRspackPlugin.Options['templateParameters'] {
  return (compilation, assets, assetTags, pluginOptions) => {
    const { mountId, templateParameters } = config.html;
    const rspackConfig = compilation.options;
    const htmlPlugin = {
      tags: assetTags,
      files: assets,
      options: pluginOptions,
    };

    const defaultOptions = {
      mountId,
      entryName,
      assetPrefix,
      compilation,
      htmlPlugin,
      rspackConfig,
    };

    return reduceConfigsWithContext({
      initial: defaultOptions,
      config: templateParameters,
      ctx: { entryName },
    });
  };
}

function getChunks(
  entryName: string,
  entryValue: (string | string[] | EntryDescription)[],
): string[] {
  const chunks = [entryName];

  for (const item of entryValue) {
    if (!isPlainObject(item)) {
      continue;
    }

    const { dependOn } = item as EntryDescription;
    if (!dependOn) {
      continue;
    }

    if (typeof dependOn === 'string') {
      chunks.unshift(dependOn);
    } else {
      chunks.unshift(...dependOn);
    }
  }

  return chunks;
}

const getTagConfig = (
  config: NormalizedEnvironmentConfig,
): TagConfig | undefined => {
  const tags = castArray(config.html.tags).filter(Boolean);

  // skip if options is empty.
  if (!tags.length) {
    return undefined;
  }

  return {
    append: true,
    hash: false,
    publicPath: true,
    tags,
  };
};

export const pluginHtml = (context: InternalContext): RsbuildPlugin => ({
  name: 'rsbuild:html',

  setup(api) {
    // Each environment resolves its default favicon from its own public directories.
    const defaultFaviconCache = new Map<string, string>();

    const resolveDefaultFavicon = (config: NormalizedEnvironmentConfig) => {
      const { publicDir } = config.server;
      const extensions = ['ico', 'png', 'svg'];
      const publicDirs = Array.from(new Set(publicDir.map(({ name }) => name)));

      // Preserve directory order in the key because it determines lookup precedence.
      const key = JSON.stringify(publicDirs);
      const defaultFavicon = defaultFaviconCache.get(key);
      if (defaultFavicon) {
        return defaultFavicon;
      }

      const faviconPaths: string[] = [];
      for (const publicDir of publicDirs) {
        for (const ext of extensions) {
          faviconPaths.push(path.join(publicDir, `favicon.${ext}`));
        }
      }

      const faviconPath = findExists(faviconPaths);
      if (faviconPath) {
        defaultFaviconCache.set(key, faviconPath);
        return faviconPath;
      }
      return undefined;
    };

    api.modifyBundlerChain(
      async (chain, { HtmlPlugin, CHAIN_ID, environment }) => {
        const { config, htmlPaths } = environment;

        if (Object.keys(htmlPaths).length === 0) {
          return;
        }

        const assetPrefix = getPublicPathFromChain(chain, false);
        const entries = chain.entryPoints.entries() || {};
        const entryNames = Object.keys(entries).filter((entryName) =>
          Boolean(htmlPaths[entryName]),
        );
        const extraDataMap = new Map<string, HtmlExtraData>();

        const finalOptions = await Promise.all(
          entryNames.map(async (entryName) => {
            const entryValue = entries[entryName].values();
            const chunks = getChunks(entryName, entryValue);
            const inject = await getInject(entryName, config);
            const filename = htmlPaths[entryName];
            const { templatePath, templateContent } = await getTemplate(
              entryName,
              config,
              api.context.rootPath,
            );
            const templateParameters = getTemplateParameters(
              entryName,
              config,
              assetPrefix,
            );

            const metaTags = await reduceConfigsWithMergedContext({
              initial: {},
              config: config.html.meta,
              ctx: { entryName },
            });
            const initialCharset = metaTags.charset;

            const pluginOptions: HtmlRspackPlugin.Options = {
              meta: metaTags,
              chunks,
              inject,
              filename,
              entryName,
              templateParameters,
              scriptLoading: config.output.module
                ? 'module'
                : config.html.scriptLoading,
            };

            if (templatePath) {
              pluginOptions.template = templatePath;
            }

            if (chunks.length > 1) {
              // load entires by the order of `chunks`
              pluginOptions.chunksSortMode = 'manual';
            }

            const extraData: HtmlExtraData = {
              entryName,
              context,
              environment,
              faviconDistPath: config.output.distPath.favicon,
            };

            extraDataMap.set(entryName, extraData);

            const tagConfig = getTagConfig(environment.config);
            if (tagConfig) {
              extraData.tagConfig = tagConfig;
            }

            pluginOptions.title = await getTitle(entryName, config);

            const favicon =
              (await getFavicon(entryName, config)) ||
              resolveDefaultFavicon(config);
            if (favicon) {
              extraData.favicon = favicon;
            }

            const finalOptions = await reduceConfigsWithContext({
              initial: pluginOptions,
              config:
                typeof config.tools.htmlPlugin === 'boolean'
                  ? {}
                  : config.tools.htmlPlugin,
              ctx: { entryName, entryValue },
            });

            const hasTemplateContent =
              finalOptions.templateContent !== undefined &&
              finalOptions.templateContent !== false;

            // fallback to the default template content
            if (!finalOptions.template && !hasTemplateContent) {
              return {
                ...finalOptions,
                template: '',
                templateContent: getDefaultTemplateContent(config.html.mountId),
              };
            }

            if (templateContent) {
              extraData.templateContent = templateContent;

              // Skip quoted attribute values and require an attribute boundary.
              const charsetRegExp =
                /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*?\scharset\s*=/i;

              // An explicit charset from tools.htmlPlugin takes precedence.
              if (
                initialCharset &&
                finalOptions.meta &&
                finalOptions.meta.charset === initialCharset &&
                charsetRegExp.test(templateContent)
              ) {
                const { charset: _, ...meta } = finalOptions.meta;
                return { ...finalOptions, meta };
              }
            }

            return finalOptions;
          }),
        );

        // Follow the order of the entryNames array to keep the HTML plugin registration order stable
        entryNames.forEach((entryName, index) => {
          chain.plugin(`${CHAIN_ID.PLUGIN.HTML}-${entryName}`).use(HtmlPlugin, [
            {
              ...finalOptions[index],
              [entryNameSymbol]: entryName,
            },
          ]);
        });

        const getExtraData = (entryName: string) => extraDataMap.get(entryName);
        const getHTMLPlugin = () => HtmlPlugin;

        chain
          .plugin('rsbuild-html-plugin')
          .use(RsbuildHtmlPlugin, [getExtraData, getHTMLPlugin]);

        if (config.html) {
          const { crossorigin } = config.html;
          if (crossorigin) {
            const formattedCrossorigin =
              crossorigin === true ? 'anonymous' : crossorigin;
            chain.output.crossOriginLoading(formattedCrossorigin);
          }
        }
      },
    );

    api.modifyHTMLTags({
      // ensure `crossorigin` and `nonce` can be applied to all tags
      order: 'post',
      handler: ({ headTags, bodyTags }, { environment }) => {
        const { config } = environment;
        const { crossorigin } = config.html;
        const allTags = [...headTags, ...bodyTags];

        if (crossorigin) {
          const formattedCrossorigin =
            crossorigin === true ? 'anonymous' : crossorigin;

          for (const tag of allTags) {
            if (
              (tag.tag === 'script' && tag.attrs?.src) ||
              (tag.tag === 'link' && tag.attrs?.rel === 'stylesheet')
            ) {
              tag.attrs.crossorigin ??= formattedCrossorigin;
            }
          }
        }

        return { headTags, bodyTags };
      },
    });

    api.modifyHTML({
      // HtmlRspackPlugin appends injected meta tags before `</head>`. With a
      // long `<head>` in a custom template, the charset meta can land after
      // the first 1024 bytes and no longer declare the encoding.
      order: 'post',
      handler: (html) => ensureCharsetWithinFirstBytes(html),
    });
  },
});
