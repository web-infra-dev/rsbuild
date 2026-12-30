import type { RspackOptionsNormalized } from '@rspack/core';

export type RunnerRequirer = (
  currentDirectory: string,
  modulePath: string[] | string,
  context?: {
    file?: BasicRunnerFile;
    esmMode?: EsmMode;
  },
) => unknown;

export type BasicRunnerFile = {
  path: string;
  content?: string;
  subPath: string;
};

export enum EsmMode {
  Unknown = 0,
  Evaluated = 1,
  Unlinked = 2,
}

export interface BasicModuleScope {
  console: Console;
  [key: string]: unknown;
}

export interface BasicGlobalContext {
  console: Console;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  [key: string]: unknown;
}

export type ModuleObject = { exports: unknown };

export type CompilerOptions = RspackOptionsNormalized;

export interface Runner {
  run(file: string): Promise<unknown>;
  getRequire(): RunnerRequirer;
}

export type RunnerFactoryOptions = {
  dist: string;
  compilerOptions: CompilerOptions;
  readFileSync: (path: string) => string;
  /** Whether the module path is an output file of the current compilation. */
  isOutputFile: (modulePath: string) => boolean;
  /** A runner cannot advance to another compilation mid-evaluation. */
  onImport?: (evaluation: Promise<unknown>) => void;
  /** Modules loaded by Node rather than from the compilation. */
  onExternal?: (specifier: string) => void;
  /** Synchronous module compilation or execution failure. */
  onError?: () => void;
};

export interface RunnerFactory {
  create(options: RunnerFactoryOptions): Runner;
}
