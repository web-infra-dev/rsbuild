import { CSS_REGEX, INLINE_QUERY_REGEX, RAW_QUERY_REGEX } from '../constants';
import { getFilename } from '../helpers';
import type { RsbuildPlugin } from '../types';
import {
  createPostCSSTransform,
  getCSSChunkFilename,
  getCSSOutputFilename,
  getLightningCSSLoaderOptions,
} from './cssShared';
import { parseMinifyOptions } from './minimize';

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
          modules: { exportsConvention, localIdentName, mode, namedExports },
        } = config.css;

        // Keep custom properties addressable by name across stylesheets and from JS.
        chain.module.parser.merge({
          'css/auto': { dashedIdents: false },
          'css/global': { dashedIdents: false },
          'css/module': { dashedIdents: false },
        });

        const pureParserOptions = mode === 'pure' ? { pure: true } : undefined;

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
          .parser({ exportType: 'text', ...pureParserOptions })
          .generator({ exportsConvention, localIdentName });
        inlineRule.resolve.preferRelative(true);

        const mainRule = cssRule.oneOf(CHAIN_ID.ONE_OF.CSS_MAIN);
        mainRule
          .type('css/auto')
          .parser({ exportType, namedExports, ...pureParserOptions })
          .sideEffects(true)
          .resolve.preferRelative(true);
        if (mode === 'global') {
          // Match the same filenames as Rspack's css/auto module type.
          const cssModules = /\.modules?\.[^.]+$/;
          for (const rule of [mainRule, inlineRule]) {
            rule.rule('css-modules').test(cssModules).type('css/global');
          }
        }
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

        if (exportType === 'style') {
          mainRule.generator({
            exportsConvention,
            localIdentName,
            runtimePublicPath: true,
          });
          return;
        }

        mainRule.generator({ exportsConvention, localIdentName });
        const { distPath } = config.output;
        const cssFilename = getFilename(config, 'css', isProd);
        chain.output
          .set('cssFilename', getCSSOutputFilename(distPath.css, cssFilename))
          .set('cssChunkFilename', getCSSChunkFilename(distPath, cssFilename));
      },
    });
  },
});
