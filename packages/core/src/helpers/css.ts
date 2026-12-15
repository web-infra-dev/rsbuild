import type { LoaderContext, NormalModule } from '@rspack/core';
import type {
  CSSLoaderOptions,
  EnvironmentConfig,
  InternalContext,
  NormalizedCSSConfig,
  RsbuildMode,
} from '../types';
import { normalizeRuleConditionPath } from './path';

export const getDefaultLocalIdentName = (isProd: boolean): string =>
  isProd ? '[local]-[hash:base64:6]' : '[path][name]__[local]-[hash:base64:6]';

export const normalizeCssOptions = (
  css: EnvironmentConfig['css'],
  mode: RsbuildMode,
): false | NormalizedCSSConfig => {
  if (!css) return false;

  const options = css === true ? undefined : css;
  const modules = options?.modules;
  return {
    exportType: options?.exportType ?? 'link',
    modules:
      modules === false
        ? false
        : {
            exclude: modules?.exclude?.map(normalizeRuleConditionPath) ?? [],
            exportsConvention: modules?.exportsConvention ?? 'camel-case',
            include: modules?.include?.map(normalizeRuleConditionPath) ?? [],
            localIdentName:
              modules?.localIdentName ??
              getDefaultLocalIdentName(mode === 'production'),
            mode: modules?.mode ?? 'local',
            namedExports: modules?.namedExports ?? false,
          },
  };
};

export const warnOnLegacyCssOptions = (
  { originalConfig, logger }: InternalContext,
  name: string,
  warned: Set<string>,
): void => {
  const environment = originalConfig.environments?.[name];
  if (
    !warned.has('output.cssModules') &&
    (originalConfig.output?.cssModules || environment?.output?.cssModules)
  ) {
    warned.add('output.cssModules');
    logger.warn(
      '[rsbuild:config] Built-in CSS ignores `output.cssModules`. Use `css.modules` instead.',
    );
  }
  if (
    !warned.has('tools.cssLoader') &&
    (originalConfig.tools?.cssLoader || environment?.tools?.cssLoader)
  ) {
    warned.add('tools.cssLoader');
    logger.warn(
      '[rsbuild:config] Built-in CSS ignores `tools.cssLoader` because it does not use css-loader.',
    );
  }
  if (
    !warned.has('tools.styleLoader') &&
    (originalConfig.tools?.styleLoader || environment?.tools?.styleLoader)
  ) {
    warned.add('tools.styleLoader');
    logger.warn(
      '[rsbuild:config] Built-in CSS ignores `tools.styleLoader` because it does not use style-loader.',
    );
  }
};

const CSS_MODULE_REGEX = /\.module(s)?\.\w+$/i;
const CSS_ICSS_REGEX = /\.icss\.\w+$/i;

export const isCSSModules = (
  modules: CSSLoaderOptions['modules'],
  loaderContext: LoaderContext,
): boolean => {
  if (!modules) {
    return false;
  }

  if (modules === true || typeof modules === 'string') {
    return true;
  }

  const { auto } = modules;

  // Align with css-loader: object-form `modules` without `auto` enables CSS Modules for all files.
  if (auto === undefined) {
    return true;
  }

  if (auto === false) {
    return false;
  }

  // Only resolve the css-loader-compatible path for `auto` checks that need it.
  // Align with css-loader: CSS Modules auto detection uses matchResource when present.
  const resourcePath =
    (loaderContext._module as NormalModule | undefined)?.matchResource ||
    loaderContext.resourcePath;

  if (auto instanceof RegExp) {
    return auto.test(resourcePath);
  }

  if (typeof auto === 'function') {
    return auto(
      resourcePath,
      loaderContext.resourceQuery,
      loaderContext.resourceFragment,
    );
  }

  return (
    CSS_MODULE_REGEX.test(resourcePath) || CSS_ICSS_REGEX.test(resourcePath)
  );
};
