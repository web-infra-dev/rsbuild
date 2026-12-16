import type { RsbuildPlugin } from '../types';

/**
 * Set some basic Rspack configs
 */
export const pluginBasic = (): RsbuildPlugin => ({
  name: 'rsbuild:basic',

  setup(api) {
    api.modifyBundlerChain(
      (chain, { isDev, isProd, target, rspack, environment, CHAIN_ID }) => {
        const { config } = environment;

        chain.name(environment.name);

        // The base directory for resolving entry points and loaders from the configuration.
        chain.context(api.context.rootPath);

        chain.mode(environment.config.mode);

        chain.infrastructureLogging({
          // Using `error` level to avoid `cache.PackFileCacheStrategy` logs
          level: 'error',
        });

        chain.watchOptions({
          // Remove the delay before rebuilding once the first file changed
          aggregateTimeout: 0,
        });

        // Disable performance hints, these logs are too complex
        chain.performance.hints(false);

        // Rspack versions that require the opt-in expose it in the normalized options.
        const { experiments } = rspack.config.getNormalizedRspackOptions({});
        chain.experiments({
          ...chain.get('experiments'),
          ...('newCache' in experiments && { newCache: true }),
          sourceImport: true,
        });

        chain.module.parser.merge({
          javascript: {
            typeReexportsPresence: 'tolerant',
          },
        });

        if (isProd) {
          chain.optimization
            .chunkIds('compact-hashed')
            .moduleIds('compact-hashed');
        }

        const usingHMR =
          config.dev.hmr &&
          target === 'web' &&
          (isDev || (config.mode === 'none' && api.context.action === 'dev'));

        if (usingHMR) {
          chain
            .plugin(CHAIN_ID.PLUGIN.HMR)
            .use(rspack.HotModuleReplacementPlugin);
        }
      },
    );
  },
});
