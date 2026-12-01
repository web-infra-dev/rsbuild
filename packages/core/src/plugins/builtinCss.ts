import { CSS_REGEX, INLINE_QUERY_REGEX, RAW_QUERY_REGEX } from '../constants';
import { getFilename } from '../helpers';
import type { CSSConfig, RsbuildPlugin } from '../types';
import {
  createPostCSSTransform,
  getCSSChunkFilename,
  getCSSOutputFilename,
  getDefaultLocalIdentName,
  getLightningCSSLoaderOptions,
} from './cssShared';
import { parseMinifyOptions } from './minimize';

const normalizeCssOptions = (css: true | CSSConfig, isProd: boolean) => {
  const options = css === true ? undefined : css;
  const modules = options?.modules;
  return {
    exportType: options?.exportType ?? 'link',
    modules: {
      exportsConvention: modules?.exportsConvention ?? 'camel-case',
      localIdentName:
        modules?.localIdentName ?? getDefaultLocalIdentName(isProd),
      namedExports: modules?.namedExports ?? false,
    },
  };
};

export const pluginBuiltinCss = (): RsbuildPlugin => ({
  name: 'rsbuild:builtin-css',
  setup(api) {
    const applyPostCSS = createPostCSSTransform(api.context.rootPath);

    api.modifyBundlerChain({
      order: 'pre',
      handler: async (chain, utils) => {
        const { environment, CHAIN_ID, isProd } = utils;
        const { config, browserslist } = environment;
        if (!config.css) return;

        const {
          exportType,
          modules: { exportsConvention, localIdentName, namedExports },
        } = normalizeCssOptions(config.css, isProd);

        const cssRule = chain.module.rule(CHAIN_ID.RULE.CSS);
        cssRule.test(CSS_REGEX).dependency({ not: 'url' });
        cssRule
          .oneOf(CHAIN_ID.ONE_OF.CSS_TEXT)
          .with({ type: 'text' })
          .type('asset/source');
        cssRule
          .oneOf(CHAIN_ID.ONE_OF.CSS_RAW)
          .resourceQuery(RAW_QUERY_REGEX)
          .type('asset/source');

        const inlineRule = cssRule
          .oneOf(CHAIN_ID.ONE_OF.CSS_INLINE)
          .resourceQuery(INLINE_QUERY_REGEX)
          .type('css/auto')
          .parser({ exportType: 'text' })
          .generator({ exportsConvention, localIdentName });
        inlineRule.resolve.preferRelative(true);

        const mainRule = cssRule.oneOf(CHAIN_ID.ONE_OF.CSS_MAIN);
        mainRule
          .type('css/auto')
          .sideEffects(true)
          .resolve.preferRelative(true);
        if (config.tools.lightningcssLoader !== false) {
          const loader = 'builtin:lightningcss-loader';
          const options = await getLightningCSSLoaderOptions(
            config,
            browserslist,
            false,
          );
          mainRule
            .use(CHAIN_ID.USE.LIGHTNINGCSS)
            .loader(loader)
            .options(options);

          // Inline CSS is embedded in JS and bypasses the CSS asset minimizer.
          inlineRule
            .use(CHAIN_ID.USE.LIGHTNINGCSS)
            .loader(loader)
            .options(
              parseMinifyOptions(config).minifyCss
                ? await getLightningCSSLoaderOptions(config, browserslist, true)
                : { ...options },
            );
        }
        await applyPostCSS(utils, mainRule, inlineRule);

        // TODO: Leave parser.exportType unset until explicit 'link' works for CSS entries with @import.
        // https://github.com/web-infra-dev/rspack/issues/16942
        if (exportType === 'style') {
          mainRule.parser({ exportType, namedExports }).generator({
            exportsConvention,
            localIdentName,
            runtimePublicPath: true,
          });
          return;
        }

        mainRule
          .parser({ namedExports })
          .generator({ exportsConvention, localIdentName });
        const { distPath } = config.output;
        const cssFilename = getFilename(config, 'css', isProd);
        chain.output
          .set('cssFilename', getCSSOutputFilename(distPath.css, cssFilename))
          .set('cssChunkFilename', getCSSChunkFilename(distPath, cssFilename));
      },
    });
  },
});
