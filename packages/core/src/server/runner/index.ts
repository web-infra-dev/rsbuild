/**
 * The following code is modified based on @rspack/test-tools/runner
 */
import { color, require } from '../../helpers';
import { CommonJsRunner } from './cjs';
import { EsmRunner } from './esm';
import type { BundleReader, CompilerOptions } from './type';

export const run = async <T>({
  bundlePath,
  compilerOptions,
  ...options
}: BundleReader & {
  bundlePath: string;
  dist: string;
  compilerOptions: CompilerOptions;
}): Promise<T> => {
  const { target, output } = compilerOptions;
  if (target === 'web' || target === 'webworker') {
    throw new Error(
      `${color.dim('[rsbuild:runner]')} Not support run ${color.yellow(
        target,
      )} resource in Rsbuild server`,
    );
  }

  if (output.module) {
    // rslint-disable-next-line @typescript-eslint/no-require-imports
    const vm = require('node:vm') as typeof import('node:vm');
    if (!vm.SourceTextModule) {
      const { TransformedEsmRunner } = await import(
        /* rspackChunkName: "esm-runner-transform" */ './transformedEsm'
      );
      return new TransformedEsmRunner(options).run(bundlePath) as Promise<T>;
    }
  }

  const Runner = output.module ? EsmRunner : CommonJsRunner;
  return new Runner({ ...options, compilerOptions, name: bundlePath }).run(
    bundlePath,
  ) as Promise<T>;
};
