import type { Rspack } from '../types';

type Deferred = {
  promise: Promise<Rspack.Stats | undefined>;
  resolve: (stats?: Rspack.Stats) => void;
};

const createDeferred = (): Deferred => {
  const deferred = {} as Deferred;

  deferred.promise = new Promise<Rspack.Stats | undefined>((resolve) => {
    deferred.resolve = resolve;
  });

  return deferred;
};

export const createCompileState = (environmentCount: number) => {
  const stats = new Array<Rspack.Stats | undefined>(environmentCount);
  const waiters = Array.from({ length: environmentCount }, createDeferred);

  return {
    reset(index: number): void {
      if (!stats[index]) {
        return;
      }

      stats[index] = undefined;
      waiters[index] = createDeferred();
    },

    done(index: number, nextStats: Rspack.Stats): void {
      if (!waiters[index]) {
        return;
      }
      stats[index] = nextStats;
      waiters[index].resolve(nextStats);
    },

    close(): void {
      stats.length = 0;
      for (const waiter of waiters.splice(0)) {
        waiter.resolve();
      }
    },

    async wait(index: number): Promise<Rspack.Stats> {
      const currentStats = stats[index] ?? (await waiters[index]?.promise);
      if (!currentStats || !waiters[index]) {
        throw new Error('[rsbuild:server] The dev server has been closed.');
      }
      return currentStats;
    },
  };
};
