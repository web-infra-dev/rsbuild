import path from 'node:path';
import {
  CSS_REGEX,
  INLINE_QUERY_REGEX,
  LOADER_PATH,
  RAW_QUERY_REGEX,
} from '../constants';
import { getFilename } from '../helpers';
import type {
  CSSModulesConfig,
  NormalizedCSSConfig,
  RsbuildPlugin,
  Rspack,
} from '../types';
import {
  createPostCSSTransform,
  type CSSRule,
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

function getCSSModulesCondition({
  include,
  exclude,
}: Required<CSSModulesConfig>): Rspack.RuleSetCondition {
  const paths = include.length
    ? [CSS_MODULES_REGEX, ...include]
    : CSS_MODULES_REGEX;
  return exclude.length ? { and: [paths, { not: exclude }] } : paths;
}

function configureCSSRule(
  rule: CSSRule,
  modules: NormalizedCSSConfig['modules'],
  parser: Rspack.CssParserOptions,
  generator?: Rspack.CssGeneratorOptions,
): void {
  rule.resolve.preferRelative(true);

  let moduleRule: CSSRule;
  if (modules && !modules.include.length && !modules.exclude.length) {
    moduleRule = rule.type('css/auto');
    if (modules.mode === 'global') {
      rule.rule('css-modules').test(CSS_MODULES_REGEX).type('css/global');
    }
  } else {
    rule.type('css').parser(parser);
    if (generator) {
      rule.generator(generator);
    }
    if (!modules) return;

    moduleRule = rule
      .rule('css-modules')
      .test(getCSSModulesCondition(modules))
      .type('css/module');
    if (modules.mode === 'global') {
      // TODO: Use css/global directly once Rspack respects its rule-level parser options.
      // https://github.com/web-infra-dev/rspack/issues/17421
      moduleRule.rule('global').type('css/global');
    }
  }

  const moduleParser: Rspack.CssAutoOrModuleParserOptions = {
    ...parser,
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
    moduleParser.pure = true;
  }

  moduleRule.parser(moduleParser).generator({
    exportsConvention: modules.exportsConvention,
    localIdentName: modules.localIdentName,
    ...generator,
  });
}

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
          .resourceQuery(INLINE_QUERY_REGEX);
        configureCSSRule(inlineRule, modules, { exportType: 'text' });

        const emitCss = config.output.emitCss ?? utils.target === 'web';
        if (exportType === 'link' && !emitCss) {
          // CSS imported by another stylesheet can still contribute to a ?inline string.
          const rule = cssRule.oneOf('css-non-emitted');
          if (modules) {
            rule.exclude.add(getCSSModulesCondition(modules));
          }
          rule
            .dependency(['esm', 'commonjs'])
            .type('css')
            .parser({ namedExports })
            .generator({ exportsOnly: true })
            .use(CHAIN_ID.USE.IGNORE_CSS)
            .loader(path.join(LOADER_PATH, 'ignoreCssLoader.mjs'));
        }

        const mainRule = cssRule
          .oneOf(CHAIN_ID.ONE_OF.CSS_MAIN)
          .sideEffects(true);
        let mainGenerator: Rspack.CssGeneratorOptions | undefined;
        if (config.output.emitCss === false) {
          mainGenerator = { exportsOnly: true };
        } else if (config.output.emitCss === true && exportType === 'link') {
          mainGenerator = { exportsOnly: false };
        }
        if (exportType === 'style') {
          mainGenerator = { ...mainGenerator, runtimePublicPath: true };
        }
        configureCSSRule(
          mainRule,
          modules,
          { exportType, namedExports },
          mainGenerator,
        );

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
