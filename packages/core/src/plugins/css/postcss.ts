import type { AcceptedPlugin, PluginCreator } from 'postcss';
import postcssrc from 'postcss-load-config';
import { reduceConfigsWithContext } from 'reduce-configs';
import { castArray, color } from '../../helpers';
import { getCompiledPath } from '../../helpers/path';
import { findWorkspaceRoot } from '../../helpers/workspace';
import type {
  ModifyBundlerChainUtils,
  NormalizedEnvironmentConfig,
  PostCSSLoaderOptions,
  PostCSSOptions,
  Rspack,
  ToolsPostCSSContext,
} from '../../types';
import { type CSSRule, getCSSSourceMap } from './shared';

type LoadedPostCSSConfig = PostCSSOptions & {
  /** Path of the resolved config file. */
  file?: string;
};

export type PostCSSConfigLoader = () => Promise<LoadedPostCSSConfig>;

export const createPostCSSConfigLoader = (
  root: string,
): PostCSSConfigLoader => {
  let configPromise: Promise<LoadedPostCSSConfig> | undefined;

  return () => {
    configPromise ??= postcssrc({}, root, {
      stopDir: findWorkspaceRoot(root),
    }).catch((err: unknown) => {
      if ((err as Error).message?.includes('No PostCSS Config found')) {
        return {};
      }
      throw err;
    });
    return configPromise;
  };
};

const isPostcssPluginCreator = (
  plugin: unknown,
): plugin is PluginCreator<unknown> =>
  typeof plugin === 'function' &&
  'postcss' in plugin &&
  Boolean(plugin.postcss);

const getPostCSSLoaderOptions = async (
  config: NormalizedEnvironmentConfig,
  postcssConfig: PostCSSOptions,
): Promise<PostCSSLoaderOptions> => {
  const extraPlugins: AcceptedPlugin[] = [];

  const context: ToolsPostCSSContext = {
    addPlugins(plugins: AcceptedPlugin | AcceptedPlugin[], options = {}) {
      const { order = 'post' } = options;
      const list = castArray(plugins);
      if (order === 'pre') {
        extraPlugins.unshift(...list);
      } else {
        extraPlugins.push(...list);
      }
    },
  };

  // Each environment can modify its own options and plugin list in tools.postcss.
  const userOptions = {
    ...postcssConfig,
    plugins: postcssConfig.plugins?.slice() ?? [],
  };

  const defaultOptions: PostCSSLoaderOptions = {
    implementation: getCompiledPath('postcss'),
    postcssOptions: userOptions,
    sourceMap: getCSSSourceMap(config),
  };

  const finalOptions = await reduceConfigsWithContext({
    initial: defaultOptions,
    config: config.tools.postcss,
    ctx: context,
  });

  finalOptions.postcssOptions ||= {};

  const updatePostcssOptions = (options: PostCSSOptions) => {
    options.plugins ||= [];

    if (extraPlugins.length) {
      options.plugins.push(...extraPlugins);
    }

    // initialize the plugin to avoid multiple initialization
    // https://github.com/web-infra-dev/rsbuild/issues/3618
    options.plugins = options.plugins.map((plugin: unknown) =>
      isPostcssPluginCreator(plugin) ? plugin() : plugin,
    );

    // always use postcss-load-config to load external config
    options.config = false;

    return options;
  };

  const { postcssOptions } = finalOptions;
  if (typeof postcssOptions === 'function') {
    const postcssOptionsWrapper = (loaderContext: Rspack.LoaderContext) => {
      const options = postcssOptions(loaderContext);

      if (typeof options !== 'object' || options === null) {
        throw new Error(
          `${color.dim('[rsbuild:css]')} \`postcssOptions\` function must return a PostCSSOptions object, got ${color.yellow(
            typeof options,
          )}.`,
        );
      }

      const mergedOptions = {
        ...userOptions,
        ...options,
        plugins: [...(userOptions.plugins || []), ...(options.plugins || [])],
      };
      return updatePostcssOptions(mergedOptions);
    };

    // always use postcss-load-config to load external config
    postcssOptionsWrapper.config = false;

    return {
      ...finalOptions,
      postcssOptions: postcssOptionsWrapper,
    };
  }

  finalOptions.postcssOptions = updatePostcssOptions(postcssOptions);
  return finalOptions;
};

export type PostCSSTransform = (
  utils: ModifyBundlerChainUtils,
  ...rules: (CSSRule | undefined)[]
) => Promise<boolean>;

export function createPostCSSTransform(
  loadPostCSSConfig: PostCSSConfigLoader,
): PostCSSTransform {
  return async ({ environment, CHAIN_ID }, ...rules) => {
    const options = await getPostCSSLoaderOptions(
      environment.config,
      await loadPostCSSConfig(),
    );
    if (
      typeof options.postcssOptions !== 'function' &&
      !options.postcssOptions?.plugins?.length
    ) {
      return false;
    }

    const loader = getCompiledPath('postcss-loader');
    for (const rule of rules) {
      rule?.use(CHAIN_ID.USE.POSTCSS).loader(loader).options(options);
    }
    return true;
  };
}
