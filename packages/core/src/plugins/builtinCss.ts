import path from 'node:path';
import {
  CSS_REGEX,
  INLINE_QUERY_REGEX,
  LOADER_PATH,
  RAW_QUERY_REGEX,
} from '../constants';
import { getFilename } from '../helpers';
import type { RsbuildPlugin, Rspack } from '../types';
import {
  createPostCSSTransform,
  getCSSChunkFilename,
  getCSSOutputFilename,
  getLightningCSSLoaderOptions,
  getWebEnvironmentForNode,
} from './cssShared';
import { parseMinifyOptions } from './minimize';

// Match the same filenames as Rspack's css/auto module type.
const CSS_MODULES_REGEX = /\.modules?\.[^.]+$/;
const CSS_FILE_REGEX = /\.css(?:\?|$)/;

const ignoreCssConflictingOrderWarning: Rspack.IgnoreWarnings[number] = (
  warning,
) =>
  warning.name === 'Conflicting order' &&
  Boolean(warning.file && CSS_FILE_REGEX.test(warning.file));

export const pluginBuiltinCss = (): RsbuildPlugin => ({
  name: 'rsbuild:builtin-css',
  setup(api) {
    const applyPostCSS = createPostCSSTransform(api.context.rootPath);

    api.modifyBundlerChain({
      order: 'pre',
      handler: async (chain, utils) => {
        const { environment, CHAIN_ID, isProd } = utils;
        const { config } = environment;
        if (!config.css) return;

        const { exportType, modules } = config.css;
        const namedExports = modules ? modules.namedExports : false;

        let moduleParserOptions:
          Rspack.CssAutoOrModuleParserOptions | undefined;
        if (modules) {
          moduleParserOptions = {
            // Keep container names so a child can query a container declared in another CSS Module.
            container: false,
            // Keep custom idents such as @counter-style names so they can be referenced across CSS Modules.
            customIdents: false,
            // With dashedIdents: false, a CSS Module keeps names like --accent so
            // other stylesheets can use var(--accent) and JS can set it by name.
            dashedIdents: false,
            // Keep CSS @function names so functions declared in one CSS Module can be called from another.
            function: false,
            // Keep grid area and line names so a child can target areas declared in another CSS Module.
            grid: false,
          };
          if (modules.mode === 'pure') {
            moduleParserOptions.pure = true;
          }
        }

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
          .type(modules ? 'css/auto' : 'css')
          .parser({ exportType: 'text', ...moduleParserOptions });
        if (modules) {
          inlineRule.generator({
            exportsConvention: modules.exportsConvention,
            localIdentName: modules.localIdentName,
          });
        }
        inlineRule.resolve.preferRelative(true);

        const emitCss = config.output.emitCss ?? utils.target === 'web';
        if (exportType === 'link' && !emitCss) {
          // CSS imported by another stylesheet can still contribute to a ?inline string.
          const rule = cssRule.oneOf('css-non-emitted');
          if (modules) {
            rule.exclude.add(CSS_MODULES_REGEX);
          }
          rule
            .dependency(['esm', 'commonjs'])
            .type('css')
            .parser({ namedExports })
            .generator({ exportsOnly: true })
            .use(CHAIN_ID.USE.IGNORE_CSS)
            .loader(path.join(LOADER_PATH, 'ignoreCssLoader.mjs'));
        }

        const mainRule = cssRule.oneOf(CHAIN_ID.ONE_OF.CSS_MAIN);
        mainRule
          .type(modules ? 'css/auto' : 'css')
          .parser({ exportType, namedExports, ...moduleParserOptions })
          .sideEffects(true)
          .resolve.preferRelative(true);
        if (modules && modules.mode === 'global') {
          for (const rule of [mainRule, inlineRule]) {
            rule.rule('css-modules').test(CSS_MODULES_REGEX).type('css/global');
          }
        }
        if (config.tools.lightningcssLoader !== false) {
          const loader = 'builtin:lightningcss-loader';
          const cssEnvironment = getWebEnvironmentForNode(utils) ?? environment;
          const { browserslist } = cssEnvironment;
          const { minifyCss } = parseMinifyOptions(cssEnvironment.config);
          // CSS embedded in JavaScript bypasses the CSS asset minimizer.
          const inlineOptions = await getLightningCSSLoaderOptions(
            config,
            browserslist,
            minifyCss,
          );
          inlineRule
            .use(CHAIN_ID.USE.LIGHTNINGCSS)
            .loader(loader)
            .options(inlineOptions);
          mainRule
            .use(CHAIN_ID.USE.LIGHTNINGCSS)
            .loader(loader)
            .options(
              minifyCss && exportType === 'link'
                ? await getLightningCSSLoaderOptions(
                    config,
                    browserslist,
                    false,
                  )
                : { ...inlineOptions },
            );
        }
        await applyPostCSS(utils, mainRule, inlineRule);

        const generator:
          Rspack.CssGeneratorOptions | Rspack.CssModuleGeneratorOptions =
          modules
            ? {
                exportsConvention: modules.exportsConvention,
                localIdentName: modules.localIdentName,
              }
            : {};
        if (config.output.emitCss === false) {
          generator.exportsOnly = true;
        } else if (config.output.emitCss === true && exportType === 'link') {
          generator.exportsOnly = false;
        }
        if (exportType === 'style') {
          generator.runtimePublicPath = true;
        }
        if (Object.keys(generator).length > 0) {
          mainRule.generator(generator);
        }

        if (exportType === 'link') {
          const { distPath } = config.output;
          const cssFilename = getFilename(config, 'css', isProd);
          chain.output
            .set('cssFilename', getCSSOutputFilename(distPath.css, cssFilename))
            .set(
              'cssChunkFilename',
              getCSSChunkFilename(distPath, cssFilename),
            );
          if (emitCss) {
            const ignoreWarnings = chain.get('ignoreWarnings');
            chain.ignoreWarnings([
              ...(ignoreWarnings ?? []),
              ignoreCssConflictingOrderWarning,
            ]);
          }
        }
      },
    });
  },
});
