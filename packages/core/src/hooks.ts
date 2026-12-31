import { isFunction } from './helpers';
import { isMultiCompiler } from './helpers/compiler';
import type {
  AsyncHook,
  EnvironmentAsyncHook,
  HookDescriptor,
  InternalContext,
  ModifyBundlerChainFn,
  ModifyEnvironmentConfigFn,
  ModifyHTMLFn,
  ModifyHTMLTagsFn,
  ModifyRsbuildConfigFn,
  ModifyRspackConfigFn,
  OnAfterBuildFn,
  OnAfterCreateCompilerFn,
  OnAfterDevCompileFn,
  OnAfterEnvironmentCompileFn,
  OnAfterStartDevServerFn,
  OnAfterStartPreviewServerFn,
  OnBeforeBuildFn,
  OnBeforeCreateCompilerFn,
  OnBeforeDevCompileFn,
  OnBeforeEnvironmentCompileFn,
  OnBeforeStartDevServerFn,
  OnBeforeStartPreviewServerFn,
  OnCloseBuildFn,
  OnCloseDevServerFn,
  OnClosePreviewServerFn,
  OnConfigResolvedFn,
  OnExitFn,
  OnRestartFn,
  Rspack,
} from './types';

export function createEnvironmentAsyncHook<
  Callback extends (...args: any[]) => any,
>(): EnvironmentAsyncHook<Callback> {
  type Hook = {
    environment?: string;
    handler: Callback;
  };
  const preGroup: Hook[] = [];
  const postGroup: Hook[] = [];
  const defaultGroup: Hook[] = [];

  const tapEnvironment = ({
    environment,
    handler: cb,
  }: {
    environment?: string;
    handler: Callback | HookDescriptor<Callback>;
  }) => {
    if (isFunction(cb)) {
      defaultGroup.push({
        environment,
        handler: cb,
      });
    } else if (cb.order === 'pre') {
      preGroup.push({
        environment,
        handler: cb.handler,
      });
    } else if (cb.order === 'post') {
      postGroup.push({
        environment,
        handler: cb.handler,
      });
    } else {
      defaultGroup.push({
        environment,
        handler: cb.handler,
      });
    }
  };

  const callChain = async ({
    environment,
    args: params,
    afterEach,
  }: {
    environment?: string;
    args: Parameters<Callback>;
    afterEach?: (args: Parameters<Callback>) => void;
  }) => {
    const callbacks = [...preGroup, ...defaultGroup, ...postGroup];

    for (const callback of callbacks) {
      // If this callback is not a global callback, the environment info should match
      if (
        environment &&
        callback.environment &&
        callback.environment !== environment
      ) {
        continue;
      }

      const result = await callback.handler(...params);

      if (result !== undefined) {
        params[0] = result;
      }

      if (afterEach) {
        afterEach(params);
      }
    }

    return params;
  };

  const callBatch = async <T = unknown>({
    environment,
    args: params,
  }: {
    environment?: string;
    args: Parameters<Callback>;
  }) => {
    const callbacks = [...preGroup, ...defaultGroup, ...postGroup];
    const results: T[] = [];

    for (const callback of callbacks) {
      // If this callback is not a global callback, the environment info should match
      if (
        environment &&
        callback.environment &&
        callback.environment !== environment
      ) {
        continue;
      }

      const result: T = await callback.handler(...params);
      results.push(result);
    }

    return results;
  };

  return {
    tapEnvironment,
    tap: (handler: Callback | HookDescriptor<Callback>) => {
      tapEnvironment({ handler });
    },
    callChain,
    callBatch,
  };
}

const SKIP_CALLBACK = Symbol('skip callback');

export function createAsyncHook<
  Callback extends (...args: any[]) => any,
>(): AsyncHook<Callback> {
  type InternalCallback = (
    ...args: Parameters<Callback>
  ) =>
    ReturnType<Callback> | Promise<ReturnType<Callback>> | typeof SKIP_CALLBACK;
  const preGroup: InternalCallback[] = [];
  const postGroup: InternalCallback[] = [];
  const defaultGroup: InternalCallback[] = [];

  const register = (cb: Callback | HookDescriptor<Callback>, once: boolean) => {
    const { handler, order } = isFunction(cb) ? { handler: cb } : cb;
    let group = defaultGroup;
    if (order === 'pre') {
      group = preGroup;
    } else if (order === 'post') {
      group = postGroup;
    }

    if (!once) {
      group.push(handler);
      return;
    }

    let called = false;
    const onceCallback: InternalCallback = (...args) => {
      // Overlapping calls may still hold snapshots of removed callbacks.
      if (called) {
        return SKIP_CALLBACK;
      }
      called = true;
      group.splice(group.indexOf(onceCallback), 1);
      return handler(...args) as ReturnType<Callback>;
    };
    group.push(onceCallback);
  };

  const callChain = async (...params: Parameters<Callback>) => {
    const callbacks = [...preGroup, ...defaultGroup, ...postGroup];

    for (const callback of callbacks) {
      const result = await callback(...params);

      if (result !== SKIP_CALLBACK && result !== undefined) {
        params[0] = result;
      }
    }

    return params;
  };

  const callBatch = async (...params: Parameters<Callback>) => {
    const callbacks = [...preGroup, ...defaultGroup, ...postGroup];
    const results: Awaited<ReturnType<Callback>>[] = [];

    for (const callback of callbacks) {
      const result = await callback(...params);
      if (result !== SKIP_CALLBACK) {
        results.push(result);
      }
    }

    return results;
  };

  return {
    tap: (cb) => register(cb, false),
    tapOnce: (cb) => register(cb, true),
    callChain,
    callBatch,
  };
}

export function initHooks(): {
  /** The following hooks are global hooks */
  onExit: AsyncHook<OnExitFn>;
  onRestart: AsyncHook<OnRestartFn>;
  onAfterBuild: AsyncHook<OnAfterBuildFn>;
  onCloseBuild: AsyncHook<OnCloseBuildFn>;
  onBeforeBuild: AsyncHook<OnBeforeBuildFn>;
  onBeforeDevCompile: AsyncHook<OnBeforeDevCompileFn>;
  onAfterDevCompile: AsyncHook<OnAfterDevCompileFn>;
  onCloseDevServer: AsyncHook<OnCloseDevServerFn>;
  onClosePreviewServer: AsyncHook<OnClosePreviewServerFn>;
  onConfigResolved: AsyncHook<OnConfigResolvedFn>;
  onAfterStartDevServer: AsyncHook<OnAfterStartDevServerFn>;
  onBeforeStartDevServer: AsyncHook<OnBeforeStartDevServerFn>;
  onAfterStartPreviewServer: AsyncHook<OnAfterStartPreviewServerFn>;
  onBeforeStartPreviewServer: AsyncHook<OnBeforeStartPreviewServerFn>;
  onAfterCreateCompiler: AsyncHook<OnAfterCreateCompilerFn>;
  onBeforeCreateCompiler: AsyncHook<OnBeforeCreateCompilerFn>;
  /**  The following hooks are related to the environment */
  modifyHTML: EnvironmentAsyncHook<ModifyHTMLFn>;
  modifyHTMLTags: EnvironmentAsyncHook<ModifyHTMLTagsFn>;
  modifyRspackConfig: EnvironmentAsyncHook<ModifyRspackConfigFn>;
  modifyBundlerChain: EnvironmentAsyncHook<ModifyBundlerChainFn>;
  modifyRsbuildConfig: AsyncHook<ModifyRsbuildConfigFn>;
  modifyEnvironmentConfig: EnvironmentAsyncHook<ModifyEnvironmentConfigFn>;
  onBeforeEnvironmentCompile: EnvironmentAsyncHook<OnBeforeEnvironmentCompileFn>;
  onAfterEnvironmentCompile: EnvironmentAsyncHook<OnAfterEnvironmentCompileFn>;
} {
  return {
    onExit: createAsyncHook<OnExitFn>(),
    onRestart: createAsyncHook<OnRestartFn>(),
    onCloseBuild: createAsyncHook<OnCloseBuildFn>(),
    onAfterBuild: createAsyncHook<OnAfterBuildFn>(),
    onBeforeBuild: createAsyncHook<OnBeforeBuildFn>(),
    onBeforeDevCompile: createAsyncHook<OnBeforeDevCompileFn>(),
    onAfterDevCompile: createAsyncHook<OnAfterDevCompileFn>(),
    onCloseDevServer: createAsyncHook<OnCloseDevServerFn>(),
    onClosePreviewServer: createAsyncHook<OnClosePreviewServerFn>(),
    onConfigResolved: createAsyncHook<OnConfigResolvedFn>(),
    onAfterStartDevServer: createAsyncHook<OnAfterStartDevServerFn>(),
    onBeforeStartDevServer: createAsyncHook<OnBeforeStartDevServerFn>(),
    onAfterStartPreviewServer: createAsyncHook<OnAfterStartPreviewServerFn>(),
    onBeforeStartPreviewServer: createAsyncHook<OnBeforeStartPreviewServerFn>(),
    onAfterCreateCompiler: createAsyncHook<OnAfterCreateCompilerFn>(),
    onBeforeCreateCompiler: createAsyncHook<OnBeforeCreateCompilerFn>(),
    modifyHTML: createEnvironmentAsyncHook<ModifyHTMLFn>(),
    modifyHTMLTags: createEnvironmentAsyncHook<ModifyHTMLTagsFn>(),
    modifyRspackConfig: createEnvironmentAsyncHook<ModifyRspackConfigFn>(),
    modifyBundlerChain: createEnvironmentAsyncHook<ModifyBundlerChainFn>(),
    modifyRsbuildConfig: createAsyncHook<ModifyRsbuildConfigFn>(),
    modifyEnvironmentConfig:
      createEnvironmentAsyncHook<ModifyEnvironmentConfigFn>(),
    onBeforeEnvironmentCompile:
      createEnvironmentAsyncHook<OnBeforeEnvironmentCompileFn>(),
    onAfterEnvironmentCompile:
      createEnvironmentAsyncHook<OnAfterEnvironmentCompileFn>(),
  };
}

export type Hooks = ReturnType<typeof initHooks>;

const onBeforeCompile = ({
  compiler,
  beforeCompile,
  beforeEnvironmentCompile,
  isWatch,
}: {
  compiler: Rspack.Compiler | Rspack.MultiCompiler;
  beforeCompile: () => Promise<any>;
  beforeEnvironmentCompile: (buildIndex: number) => Promise<any>;
  isWatch?: boolean;
}): void => {
  const name = 'rsbuild:beforeCompile';

  if (isMultiCompiler(compiler)) {
    const { compilers } = compiler;

    let waitBeforeCompileDone: Promise<void> | undefined;

    // Executed when a watching compilation has been invalidated (re-compilation)
    compiler.hooks.invalid.tap(name, () => {
      waitBeforeCompileDone = undefined;
    });

    for (let index = 0; index < compilers.length; index++) {
      const compiler = compilers[index];
      const runHook = isWatch ? compiler.hooks.watchRun : compiler.hooks.run;

      runHook.tapPromise(name, async () => {
        if (!waitBeforeCompileDone) {
          waitBeforeCompileDone = beforeCompile();
        }

        // beforeCompile hook should done before beforeEnvironmentCompile run
        await waitBeforeCompileDone;
        await beforeEnvironmentCompile(index);
      });
    }
  } else {
    const runHook = isWatch ? compiler.hooks.watchRun : compiler.hooks.run;
    runHook.tapPromise(name, async () => {
      await beforeCompile();
      await beforeEnvironmentCompile(0);
    });
  }
};

const onCompileDone = ({
  compiler,
  onDone,
  onEnvironmentDone,
  MultiStatsCtor,
}: {
  compiler: Rspack.Compiler | Rspack.MultiCompiler;
  onDone: (stats: Rspack.Stats | Rspack.MultiStats) => Promise<void>;
  onEnvironmentDone: (buildIndex: number, stats: Rspack.Stats) => Promise<void>;
  MultiStatsCtor: new (stats: Rspack.Stats[]) => Rspack.MultiStats;
}): void => {
  // The MultiCompiler of Rspack does not supports `done.tapPromise`,
  // so we need to use the `done` hook of `MultiCompiler.compilers` to implement it.
  if (isMultiCompiler(compiler)) {
    const { compilers } = compiler;
    const compilerStats: Rspack.Stats[] = [];
    let doneCompilers = 0;

    for (let index = 0; index < compilers.length; index++) {
      const compiler = compilers[index];
      let compilerDone = false;
      // Advances whenever this compiler is invalidated or restarted.
      let generation = 0;
      // Captured at compilation start; unchanged if that compilation is invalidated.
      let compilationGeneration = 0;

      compiler.hooks.done.tapPromise('rsbuild:done', async (stats) => {
        const currentGeneration = compilationGeneration;
        await onEnvironmentDone(index, stats);

        // An invalidation or restart can supersede an asynchronous environment hook.
        if (currentGeneration !== generation) {
          return;
        }

        if (!compilerDone) {
          compilerDone = true;
          doneCompilers++;
        }

        compilerStats[index] = stats;

        if (doneCompilers === compilers.length) {
          await onDone(new MultiStatsCtor(compilerStats));
        }
      });

      const resetDoneState = () => {
        generation++;
        if (compilerDone) {
          compilerDone = false;
          doneCompilers--;
        }
      };

      compiler.hooks.invalid.tap('rsbuild:done', resetDoneState);
      // A watch compilation can restart without another invalid hook.
      // Reset before asynchronous watchRun hooks can delay the new compilation.
      compiler.hooks.watchRun.tap(
        { name: 'rsbuild:done', stage: -Infinity },
        () => {
          resetDoneState();
          compilationGeneration = generation;
        },
      );
    }
  } else {
    compiler.hooks.done.tapPromise('rsbuild:done', async (stats) => {
      await onEnvironmentDone(0, stats);
      await onDone(stats);
    });
  }
};

export const registerBuildHook = ({
  context,
  isWatch,
  compiler,
  rspackConfigs,
  MultiStatsCtor,
}: {
  rspackConfigs: Rspack.Configuration[];
  context: InternalContext;
  compiler: Rspack.Compiler | Rspack.MultiCompiler;
  isWatch: boolean;
  MultiStatsCtor: new (stats: Rspack.Stats[]) => Rspack.MultiStats;
}): void => {
  let isFirstCompile = true;

  const { environmentList } = context;

  const beforeCompile = () =>
    context.hooks.onBeforeBuild.callBatch({
      bundlerConfigs: rspackConfigs,
      environments: context.environments,
      isWatch,
      isFirstCompile,
    });

  const beforeEnvironmentCompile = (buildIndex: number) => {
    const environment = environmentList[buildIndex];
    return context.hooks.onBeforeEnvironmentCompile.callBatch({
      environment: environment.name,
      args: [
        {
          bundlerConfig: rspackConfigs[buildIndex],
          environment,
          isWatch,
          isFirstCompile,
        },
      ],
    });
  };

  const onDone = async (stats: Rspack.Stats | Rspack.MultiStats) => {
    const shouldLogWatching = isWatch && isFirstCompile;
    const promise = context.hooks.onAfterBuild.callBatch({
      isFirstCompile,
      stats,
      environments: context.environments,
      isWatch,
    });
    isFirstCompile = false;
    await promise;

    if (shouldLogWatching) {
      context.logger.info('watching for changes...');
    }
  };

  const onEnvironmentDone = async (index: number, stats: Rspack.Stats) => {
    const environment = environmentList[index];
    const time = context.buildState.time[environment.name] ?? 0;

    await context.hooks.onAfterEnvironmentCompile.callBatch({
      environment: environment.name,
      args: [
        {
          isFirstCompile,
          stats,
          environment,
          isWatch,
          time,
        },
      ],
    });
  };

  onBeforeCompile({
    compiler,
    beforeCompile,
    beforeEnvironmentCompile,
    isWatch,
  });

  onCompileDone({
    compiler,
    onDone,
    onEnvironmentDone,
    MultiStatsCtor,
  });
};

export const registerDevHook = ({
  context,
  compiler,
  bundlerConfigs,
  MultiStatsCtor,
}: {
  bundlerConfigs: Rspack.Configuration[];
  context: InternalContext;
  compiler: Rspack.Compiler | Rspack.MultiCompiler;
  MultiStatsCtor: new (stats: Rspack.Stats[]) => Rspack.MultiStats;
}): void => {
  let isFirstCompile = true;

  const { environmentList } = context;

  const beforeCompile = () =>
    context.hooks.onBeforeDevCompile.callBatch({
      bundlerConfigs,
      environments: context.environments,
      isFirstCompile,
      isWatch: true,
    });

  const beforeEnvironmentCompile = (buildIndex: number) => {
    const environment = environmentList[buildIndex];
    return context.hooks.onBeforeEnvironmentCompile.callBatch({
      environment: environment.name,
      args: [
        {
          bundlerConfig: bundlerConfigs[buildIndex],
          environment,
          isWatch: true,
          isFirstCompile,
        },
      ],
    });
  };

  const onDone = async (stats: Rspack.Stats | Rspack.MultiStats) => {
    const promise = context.hooks.onAfterDevCompile.callBatch({
      isFirstCompile,
      stats,
      environments: context.environments,
    });
    isFirstCompile = false;
    await promise;
  };

  const onEnvironmentDone = async (index: number, stats: Rspack.Stats) => {
    const environment = environmentList[index];
    const time = context.buildState.time[environment.name] ?? 0;

    await context.hooks.onAfterEnvironmentCompile.callBatch({
      environment: environment.name,
      args: [
        {
          isFirstCompile,
          stats,
          environment,
          isWatch: true,
          time,
        },
      ],
    });
  };

  onBeforeCompile({
    compiler,
    beforeEnvironmentCompile,
    beforeCompile,
    isWatch: true,
  });

  onCompileDone({
    compiler,
    onDone,
    onEnvironmentDone,
    MultiStatsCtor,
  });
};
