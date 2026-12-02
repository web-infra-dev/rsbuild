import { CSS_REGEX, INLINE_QUERY_REGEX, RAW_QUERY_REGEX } from '../constants';
import { getFilename } from '../helpers';
import type { RsbuildPlugin, Rspack } from '../types';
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

        // With dashedIdents: false, a CSS Module keeps names like --accent so
        // other stylesheets can use var(--accent) and JS can set it by name.
        const moduleParserOptions =
          mode === 'pure'
            ? { dashedIdents: false, pure: true }
            : { dashedIdents: false };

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
          .parser({ exportType: 'text', ...moduleParserOptions })
          .generator({ exportsConvention, localIdentName });
        inlineRule.resolve.preferRelative(true);

        const mainRule = cssRule.oneOf(CHAIN_ID.ONE_OF.CSS_MAIN);
        mainRule
          .type('css/auto')
          .parser({ exportType, namedExports, ...moduleParserOptions })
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
          // CSS embedded in JavaScript bypasses the CSS asset minimizer.
          const { minifyCss } = parseMinifyOptions(config);
          // Inline CSS rendered on the server uses the client's targets and minification.
          const webEnvironment =
            utils.target === 'node'
              ? Object.values(utils.environments).find(
                  (env) => env.config.output.target === 'web',
                )
              : undefined;
          const inlineTargets = webEnvironment?.browserslist ?? browserslist;
          const inlineMinify = webEnvironment
            ? parseMinifyOptions(webEnvironment.config).minifyCss
            : minifyCss;
          const inlineOptions = await getLightningCSSLoaderOptions(
            config,
            inlineTargets,
            inlineMinify,
          );
          inlineRule
            .use(CHAIN_ID.USE.LIGHTNINGCSS)
            .loader(loader)
            .options(inlineOptions);

          const mainMinify = exportType === 'style' && minifyCss;
          mainRule
            .use(CHAIN_ID.USE.LIGHTNINGCSS)
            .loader(loader)
            .options(
              inlineTargets === browserslist && inlineMinify === mainMinify
                ? { ...inlineOptions }
                : await getLightningCSSLoaderOptions(
                    config,
                    browserslist,
                    mainMinify,
                  ),
            );
        }
        await applyPostCSS(utils, mainRule, inlineRule);

        const generator: Rspack.CssModuleGeneratorOptions = {
          exportsConvention,
          localIdentName,
        };
        if (config.output.emitCss === false) {
          generator.exportsOnly = true;
        } else if (config.output.emitCss === true && exportType === 'link') {
          generator.exportsOnly = false;
        }
        if (exportType === 'style') {
          generator.runtimePublicPath = true;
        }
        mainRule.generator(generator);

        if (exportType === 'link') {
          const { distPath } = config.output;
          const cssFilename = getFilename(config, 'css', isProd);
          chain.output
            .set('cssFilename', getCSSOutputFilename(distPath.css, cssFilename))
            .set(
              'cssChunkFilename',
              getCSSChunkFilename(distPath, cssFilename),
            );
        }
      },
    });
  },
});
