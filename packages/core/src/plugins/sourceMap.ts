import { JS_REGEX } from '../constants';
import { normalizeRuleConditionPath } from '../helpers/path';
import type {
  NormalizedEnvironmentConfig,
  RsbuildPlugin,
  Rspack,
  RspackChain,
  SourceMapExtractOptions,
  SourceMapExtractTarget,
} from '../types';

type ExtractRuleConfig = {
  name: string;
  test: Rspack.RuleSetCondition;
  target: SourceMapExtractTarget;
};

const getDevtool = (config: NormalizedEnvironmentConfig): Rspack.DevTool => {
  const { sourceMap } = config.output;
  const isProd = config.mode === 'production';

  if (sourceMap === false) {
    return false;
  }
  if (sourceMap === true) {
    return isProd ? 'source-map' : 'cheap-module-source-map';
  }

  const jsDevtool =
    sourceMap.js ?? (isProd ? false : 'cheap-module-source-map');
  let cssDevtool = sourceMap.css;
  if (jsDevtool === false && cssDevtool) {
    return [
      { type: 'css', use: cssDevtool === true ? 'source-map' : cssDevtool },
    ];
  }

  if (typeof jsDevtool !== 'string') {
    return jsDevtool;
  }

  // Prevent built-in CSS from inheriting the JavaScript source map settings.
  if (!cssDevtool && config.css) {
    return [{ type: 'javascript', use: jsDevtool }];
  }

  // Only JavaScript supports eval. Preserve modifiers such as "nosources" for CSS.
  if (cssDevtool === true && jsDevtool.startsWith('eval')) {
    cssDevtool =
      jsDevtool === 'eval'
        ? 'source-map'
        : (jsDevtool.slice('eval-'.length) as Rspack.CssDevToolValue);
  }

  if (typeof cssDevtool === 'string') {
    return [
      { type: 'javascript', use: jsDevtool },
      { type: 'css', use: cssDevtool },
    ];
  }

  return jsDevtool;
};

export const pluginSourceMap = (): RsbuildPlugin => ({
  name: 'rsbuild:source-map',

  setup(api) {
    const normalizeExtractTarget = (
      target: boolean | SourceMapExtractTarget | undefined,
    ): false | SourceMapExtractTarget => {
      if (!target) return false;
      if (target === true) return {};

      return {
        include: target.include?.map(normalizeRuleConditionPath),
        exclude: target.exclude?.map(normalizeRuleConditionPath),
      };
    };

    const normalizeExtractOptions = (
      extract: SourceMapExtractOptions = {},
    ): ExtractRuleConfig | false => {
      const hasLegacyJs = 'js' in extract;
      const hasFlatFields =
        extract.test !== undefined ||
        extract.include !== undefined ||
        extract.exclude !== undefined;

      // TODO: remove legacy `extract.js` support in the next major release.
      // Keep `extract.js: false` as an explicit opt-out for merged configs.
      if (extract.js === false) return false;

      // Preserve the deprecated `extract.js` shape when it is used by itself.
      if (hasLegacyJs && !hasFlatFields) {
        const legacyJs = normalizeExtractTarget(extract.js);
        if (!legacyJs) return false;

        return {
          name: 'source-map-extract-js',
          test: JS_REGEX,
          target: legacyJs,
        };
      }

      const { test, include, exclude } = extract;

      return {
        name: 'source-map-extract',
        test: test ?? JS_REGEX,
        target: {
          include: include?.map(normalizeRuleConditionPath),
          exclude: exclude?.map(normalizeRuleConditionPath),
        },
      };
    };

    const getExtractConfig = (config: NormalizedEnvironmentConfig) => {
      const { sourceMap } = config.output;

      if (typeof sourceMap !== 'object' || !sourceMap.extract) return false;
      if (sourceMap.extract === true) return normalizeExtractOptions();
      if (typeof sourceMap.extract !== 'object') return false;
      return normalizeExtractOptions(sourceMap.extract);
    };

    const applyExtractRule = (
      chain: RspackChain,
      extractConfig: ExtractRuleConfig,
    ) => {
      const { name, test, target } = extractConfig;
      const rule = chain.module
        .rule(name)
        .test(test)
        .set('extractSourceMap', true);

      const { include, exclude } = target;
      if (include) {
        for (const condition of include) {
          rule.include.add(condition);
        }
      }

      if (exclude) {
        for (const condition of exclude) {
          rule.exclude.add(condition);
        }
      }
    };

    api.modifyBundlerChain({
      order: 'pre',
      handler: (chain, { environment }) => {
        const extractConfig = getExtractConfig(environment.config);
        if (!extractConfig) return;

        applyExtractRule(chain, extractConfig);
      },
    });

    api.modifyBundlerChain((chain, { environment, isDev, target }) => {
      chain.devtool(getDevtool(environment.config));

      // Absolute paths help debuggers resolve breakpoints in web development.
      // Relative paths keep source maps portable in other environments.
      const sourceMapTemplate =
        isDev && target === 'web'
          ? '[absolute-resource-path]'
          : '[relative-resource-path]';

      chain.output
        .devtoolModuleFilenameTemplate(sourceMapTemplate)
        .devtoolFallbackModuleFilenameTemplate(`${sourceMapTemplate}?[hash]`);
    });
  },
});
