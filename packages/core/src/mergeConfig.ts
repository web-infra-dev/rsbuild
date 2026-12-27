import {
  cloneDeep,
  isPlainObject,
  normalizeCopyOptions,
  normalizeFilenameHash,
  proxyMapToRules,
} from './helpers';
import type { NormalizedDataUriLimit, RsbuildConfig } from './types';

const OVERRIDE_PATHS = new Set([
  'performance.removeConsole',
  'output.inlineScripts',
  'output.inlineStyles',
  'output.cssModules.auto',
  'output.cssModules.mode',
  'output.manifest.filter',
  'output.manifest.generate',
  'output.overrideBrowserslist',
  'performance.printFileSize.exclude',
  'performance.printFileSize.include',
  'performance.printFileSize.total',
  'server.open',
  'server.compress.filter',
  'server.cors.origin',
  'server.printUrls',
  'resolve.extensions',
  'resolve.conditionNames',
  'resolve.mainFields',
  'splitChunks.chunks',
  'dev.writeToDisk',
  'dev.cliShortcuts.custom',
  'dev.client.overlay.errors',
  'dev.client.overlay.runtime',
  'provider',
  'customLogger',
]);

/**
 * When merging configs, some properties prefer `override` over `merge to array`
 */
const isOverridePath = (key: string) => {
  // ignore environments name prefix, such as `environments.web`
  let realKey = key;
  if (key.startsWith('environments.')) {
    const index = key.indexOf('.', 'environments.'.length);
    realKey = index === -1 ? '' : key.slice(index + 1);
  }
  return (
    OVERRIDE_PATHS.has(realKey) ||
    // output.filename.* supports function but we should not merge them as array
    realKey.startsWith('output.filename.')
  );
};

const merge = (x: unknown, y: unknown, path = ''): unknown => {
  // force some keys to override
  if (isOverridePath(path)) {
    return y ?? x;
  }

  // ignore undefined property
  if (x === undefined) {
    return isPlainObject(y) ? cloneDeep(y) : y;
  }
  if (y === undefined) {
    return isPlainObject(x) ? cloneDeep(x) : x;
  }

  const typeX = typeof x;
  const typeY = typeof y;

  // no need to merge boolean with object or function, such as `tools.htmlPlugin`
  if (typeX === 'boolean' || typeY === 'boolean') {
    return y;
  }

  // combine array
  const isArrayX = Array.isArray(x);
  const isArrayY = Array.isArray(y);
  // Keep proxy maps keyed by path unless one side uses ordered rules.
  if (path === 'server.proxy') {
    if (isArrayX && isPlainObject(y)) return x.concat(proxyMapToRules(y));
    if (isArrayY && isPlainObject(x)) return proxyMapToRules(x).concat(y);
  }
  if (isArrayX && isArrayY) {
    return x.concat(y);
  } else if (isArrayX) {
    return [...x, y];
  } else if (isArrayY) {
    return [x, ...y];
  }

  // convert function to chained function
  if (typeX === 'function' || typeY === 'function') {
    return [x, y];
  }

  if (!isPlainObject(x) || !isPlainObject(y)) {
    return y;
  }

  const merged: Record<PropertyKey, unknown> = {};
  const xKeys = Object.keys(x);
  const yKeys = Object.keys(y);
  // Linear lookup avoids a Set allocation when either object has few keys.
  const xKeySet =
    xKeys.length > 8 && yKeys.length > 8 ? new Set(xKeys) : undefined;

  for (const key of xKeys) {
    const childPath = path ? `${path}.${key}` : key;
    merged[key] = merge(x[key], y[key], childPath);
  }
  for (const key of yKeys) {
    if (!(xKeySet ? xKeySet.has(key) : xKeys.includes(key))) {
      const childPath = path ? `${path}.${key}` : key;
      merged[key] = merge(x[key], y[key], childPath);
    }
  }

  // Preserve symbol properties without deep merging or chaining functions.
  const sources: Record<PropertyKey, unknown>[] = [x, y];
  for (const source of sources) {
    for (const key of Object.getOwnPropertySymbols(source)) {
      if (Object.prototype.propertyIsEnumerable.call(source, key)) {
        const value = source[key];
        if (value !== undefined) {
          merged[key] = value;
        }
      }
    }
  }

  return merged;
};

/**
 * Preprocess config before merging to convert the raw config into a consistent
 * object-based structure. This ensures some properties can be merged as expected.
 */
const normalizeConfigStructure = <T = RsbuildConfig>(config: T): T => {
  let { dev, output, environments } = config as RsbuildConfig;
  const normalizedConfig = { ...config } as RsbuildConfig;

  if (normalizedConfig.css === true) {
    normalizedConfig.css = {};
  }

  if (output) {
    output = { ...output };

    if (output.copy) {
      output.copy = normalizeCopyOptions(output.copy);
    }
    if (typeof output.distPath === 'string') {
      output.distPath = { root: output.distPath };
    }
    if (typeof output.filenameHash === 'string') {
      output.filenameHash = normalizeFilenameHash(output.filenameHash);
    }
    if (typeof output.manifest === 'string') {
      output.manifest = { filename: output.manifest };
    }
    const { dataUriLimit } = output;
    if (typeof dataUriLimit === 'number') {
      output.dataUriLimit = {
        svg: dataUriLimit,
        font: dataUriLimit,
        image: dataUriLimit,
        media: dataUriLimit,
        assets: dataUriLimit,
      } satisfies NormalizedDataUriLimit;
    }

    normalizedConfig.output = output;
  }

  if (dev) {
    dev = { ...dev };

    if (dev.watchFiles && !Array.isArray(dev.watchFiles)) {
      dev.watchFiles = [dev.watchFiles];
    }

    normalizedConfig.dev = dev;
  }

  // Environment configs accept the same shorthand values as the top level.
  if (environments) {
    environments = { ...environments };

    for (const [name, environment] of Object.entries(environments)) {
      if (environment) {
        environments[name] = normalizeConfigStructure(environment);
      }
    }

    normalizedConfig.environments = environments;
  }

  return normalizedConfig as T;
};

/**
 * Deeply merges multiple Rsbuild configuration objects.
 *
 * This function returns a new merged configuration object and does not modify
 * the input configuration objects.
 */
export const mergeRsbuildConfig = <T = RsbuildConfig>(
  ...originalConfigs: (T | undefined)[]
): T => {
  const configs = originalConfigs
    .filter((config) => config !== undefined)
    .map(normalizeConfigStructure);

  // In most cases there will be two configs so we perform this check first
  if (configs.length === 2) {
    return merge(configs[0], configs[1]) as T;
  }
  if (configs.length === 0) {
    return {} as T;
  }
  return configs.reduce(
    (result, config) => merge(result, config) as T,
    {} as T,
  );
};
