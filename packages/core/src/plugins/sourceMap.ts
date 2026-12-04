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
import { getCSSSourceMap } from './cssShared';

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
  if (sourceMap.js === undefined) {
    return isProd ? false : 'cheap-module-source-map';
  }
  return sourceMap.js;
};

class JsSourceMapPlugin {
  apply(compiler: Rspack.Compiler): void {
    const name = 'JsSourceMapPlugin';
    compiler.hooks.afterEnvironment.tap({ name, stage: Infinity }, () => {
      const { devtool, output } = compiler.options;
      if (!devtool || devtool.startsWith('eval')) return;

      // Use the resolved output options, including any tools.rspack overrides.
      const cheap = devtool.includes('cheap');
      new compiler.rspack.SourceMapDevToolPlugin({
        test: /\.[cm]?js($|\?)/i,
        filename: devtool.includes('inline') ? null : output.sourceMapFilename,
        append: devtool.includes('hidden') ? false : undefined,
        module: !cheap || devtool.includes('module'),
        columns: !cheap,
        noSources: devtool.includes('nosources'),
        debugIds: devtool.includes('debugids'),
        moduleFilenameTemplate: output.devtoolModuleFilenameTemplate,
        fallbackModuleFilenameTemplate:
          output.devtoolFallbackModuleFilenameTemplate,
        namespace: output.devtoolNamespace,
      }).apply(compiler);

      // Skip Rspack's automatic JS + CSS plugin, then restore devtool for
      // loaders and plugins that read it during compilation.
      compiler.options.devtool = false;
      compiler.hooks.afterPlugins.tap({ name, stage: -Infinity }, () => {
        compiler.options.devtool = devtool;
      });
    });
  }
}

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

    api.modifyBundlerChain((chain, { rspack, environment, isDev, target }) => {
      const { config } = environment;

      const devtool = getDevtool(config);
      chain.devtool(devtool);

      // Absolute paths help debuggers resolve breakpoints in web development.
      // Relative paths keep source maps portable in other environments.
      const sourceMapTemplate =
        isDev && target === 'web'
          ? '[absolute-resource-path]'
          : '[relative-resource-path]';
      const sourceMapFallbackTemplate = `${sourceMapTemplate}?[hash]`;

      chain.output
        .devtoolModuleFilenameTemplate(sourceMapTemplate)
        .devtoolFallbackModuleFilenameTemplate(sourceMapFallbackTemplate);

      const cssSourceMap = getCSSSourceMap(config);
      if (
        devtool &&
        !cssSourceMap &&
        config.css &&
        config.css.exportType === 'link' &&
        (config.output.emitCss ?? target === 'web')
      ) {
        chain.plugin('source-map-js').use(JsSourceMapPlugin);
      }

      // When JS source map is disabled, but CSS source map is enabled,
      // add `SourceMapDevToolPlugin` to let Rspack generate CSS source map.
      if (!devtool && cssSourceMap) {
        chain.plugin('source-map-css').use(rspack.SourceMapDevToolPlugin, [
          {
            test: /\.css$/,
            filename: '[file].map[query]',
            moduleFilenameTemplate: sourceMapTemplate,
            fallbackModuleFilenameTemplate: sourceMapFallbackTemplate,
          },
        ]);
      }
    });
  },
});
