import { posix } from 'node:path';
import { reduceConfigs } from 'reduce-configs';
import type {
  EnvironmentContext,
  ModifyBundlerChainUtils,
  NormalizedEnvironmentConfig,
  Rspack,
  RspackChain,
} from '../../types';

export type CSSRule = RspackChain.Rule<RspackChain.Rule>;

export const getCSSOutputFilename = (
  distPath: string,
  filename: Rspack.CssFilename,
): Rspack.CssFilename =>
  typeof filename === 'function'
    ? (...args) => posix.join(distPath, filename(...args))
    : posix.join(distPath, filename);

export const getCSSChunkFilename = (
  { css, cssAsync }: NormalizedEnvironmentConfig['output']['distPath'],
  filename: Rspack.CssFilename,
): Rspack.CssFilename =>
  getCSSOutputFilename(cssAsync ?? (css ? `${css}/async` : 'async'), filename);

// Use the web environment's browserslist and minification settings for SSR so
// that vendor prefixes and CSS formatting match during hydration.
export function getWebEnvironmentForNode({
  target,
  environments,
}: ModifyBundlerChainUtils): EnvironmentContext | undefined {
  if (target === 'node') {
    return Object.values(environments).find(
      (env) => env.config.output.target === 'web',
    );
  }
}

export function getLightningCSSLoaderOptions(
  config: NormalizedEnvironmentConfig,
  targets: string[],
  minify: boolean,
): Promise<Rspack.LightningcssLoaderOptions> {
  const userOptions = config.tools.lightningcssLoader;
  const initialOptions: Rspack.LightningcssLoaderOptions = {
    targets,
    errorRecovery: true,
  };

  if (minify) {
    initialOptions.minify = true;
  }

  return reduceConfigs<Rspack.LightningcssLoaderOptions>({
    initial: initialOptions,
    config: typeof userOptions === 'boolean' ? undefined : userOptions,
  });
}

export const getCSSSourceMap = (
  config: NormalizedEnvironmentConfig,
): boolean => {
  const { sourceMap } = config.output;
  return typeof sourceMap === 'boolean' ? sourceMap : Boolean(sourceMap.css);
};
