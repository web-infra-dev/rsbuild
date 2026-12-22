import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { color } from '../src/helpers';
import { run } from '../src/server/runner';
import { TransformedEsmRunner } from '../src/server/runner/transformedEsm';
import type { CompilerOptions } from '../src/server/runner/type';

type ModuleFixture = readonly [moduleId: string, code: string];
type TestNamespace = Record<string, unknown>;

const DEFAULT_DIST = path.resolve('/virtual/module-runner-dist');

const createRunner = (
  entries: ReadonlyArray<ModuleFixture>,
  dist = DEFAULT_DIST,
) => {
  const files = new Map(
    entries.map(([moduleId, code]) => [path.resolve(dist, moduleId), code]),
  );
  return new TransformedEsmRunner({
    dist,
    isOutputFile: (fileName) => files.has(fileName),
    readFileSync: (fileName) => {
      const content = files.get(fileName);
      if (content === undefined) {
        throw new Error(`Unknown output file: ${fileName}`);
      }
      return content;
    },
  });
};

let externalIndex = 0;
const externalModule = (source: string): string =>
  `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}#module-runner-${externalIndex++}`;

test('runs ESM bundle output through the server runner', async () => {
  const files = new Map([
    [path.join(DEFAULT_DIST, 'entry.mjs'), 'export const value = 42;'],
  ]);
  const options = {
    compilerOptions: {
      output: { module: true },
      target: 'node',
    } as CompilerOptions,
    dist: DEFAULT_DIST,
    isOutputFile: (fileName: string) => files.has(fileName),
    readFileSync: (fileName: string) => files.get(fileName)!,
  };

  await expect(
    run({ bundlePath: 'entry.mjs', ...options }),
  ).resolves.toMatchObject({ value: 42 });
});

test('evaluates basic exports once and shares concurrent evaluation', async () => {
  const stateKey = '__rsbuildTransformedEsmEvaluationCount';
  const runner = createRunner([
    [
      'entry.mjs',
      `globalThis[${JSON.stringify(stateKey)}] = (globalThis[${JSON.stringify(stateKey)}] || 0) + 1;
export const value = 42;
export default 'default';`,
    ],
  ]);

  try {
    const [first, second] = (await Promise.all([
      runner.run('entry.mjs'),
      runner.run('entry.mjs'),
    ])) as TestNamespace[];
    expect(first).toBe(second);
    expect(first).toMatchObject({ default: 'default', value: 42 });
    expect((globalThis as TestNamespace)[stateKey]).toBe(1);
  } finally {
    delete (globalThis as TestNamespace)[stateKey];
  }
});

test('evaluates local dependencies in source order and supports late dynamic import', async () => {
  const stateKey = '__rsbuildTransformedEsmOrder';
  const runner = createRunner([
    [
      'entry.mjs',
      `import './first.mjs';
import './second.mjs';
export const order = globalThis[${JSON.stringify(stateKey)}];
export const load = () => import('./lazy.mjs');`,
    ],
    ['first.mjs', `globalThis[${JSON.stringify(stateKey)}] = 'first';`],
    [
      'second.mjs',
      `globalThis[${JSON.stringify(stateKey)}] += ':second';
await Promise.resolve();`,
    ],
    ['lazy.mjs', `export const value = 'lazy';`],
  ]);

  try {
    const result = (await runner.run('entry.mjs')) as {
      order: string;
      load(): Promise<unknown>;
    };
    expect(result.order).toBe('first:second');
    await expect(result.load()).resolves.toMatchObject({ value: 'lazy' });
  } finally {
    delete (globalThis as TestNamespace)[stateKey];
  }
});

test('propagates top-level await completion and rejection', async () => {
  const completed = createRunner([
    [
      'entry.mjs',
      `import { value } from './dependency.mjs'; export const result = value;`,
    ],
    [
      'dependency.mjs',
      `await Promise.resolve(); export const value = 'completed';`,
    ],
  ]);
  await expect(completed.run('entry.mjs')).resolves.toMatchObject({
    result: 'completed',
  });

  const rejected = createRunner([
    [
      'entry.mjs',
      `import './dependency.mjs'; export const unreachable = true;`,
    ],
    ['dependency.mjs', `await Promise.reject(new Error('TLA rejected'));`],
  ]);
  await expect(rejected.run('entry.mjs')).rejects.toThrow('TLA rejected');
});

test('shares dependency evaluation across concurrent importers', async () => {
  const stateKey = '__rsbuildTransformedEsmDependencyCount';
  const runner = createRunner([
    ['first.mjs', `import { value } from './shared.mjs'; export { value };`],
    ['second.mjs', `import { value } from './shared.mjs'; export { value };`],
    [
      'shared.mjs',
      `globalThis[${JSON.stringify(stateKey)}] = (globalThis[${JSON.stringify(stateKey)}] || 0) + 1;
await Promise.resolve();
export const value = globalThis[${JSON.stringify(stateKey)}];`,
    ],
  ]);

  try {
    const [first, second] = (await Promise.all([
      runner.run('first.mjs'),
      runner.run('second.mjs'),
    ])) as TestNamespace[];
    expect(first.value).toBe(1);
    expect(second.value).toBe(1);
    expect((globalThis as TestNamespace)[stateKey]).toBe(1);
  } finally {
    delete (globalThis as TestNamespace)[stateKey];
  }
});

test('supports mutually cyclic bundle modules', async () => {
  const runner = createRunner([
    [
      'entry.mjs',
      `import { readB } from './b.mjs';
export const valueA = 'A';
export const readA = () => valueA;
export const cycle = () => readB();`,
    ],
    [
      'b.mjs',
      `import { readA } from './entry.mjs';
export const readB = () => readA() + 'B';`,
    ],
  ]);

  const result = (await runner.run('entry.mjs')) as { cycle(): string };
  expect(result.cycle()).toBe('AB');
});

test('evaluates both sides of a static cycle imported concurrently', async () => {
  const runner = createRunner([
    [
      'entry.mjs',
      `const [a, b] = await Promise.all([import('./a.mjs'), import('./b.mjs')]);
export const result = [a.read(), b.read()];`,
    ],
    [
      'a.mjs',
      `import { b } from './b.mjs'; export const a = 1; export const read = () => b;`,
    ],
    [
      'b.mjs',
      `import { a } from './a.mjs'; export const b = 2; export const read = () => a;`,
    ],
  ]);

  await expect(runner.run('entry.mjs')).resolves.toMatchObject({
    result: [2, 1],
  });
});

test('waits for the entire cycle before returning a member to an outside importer', async () => {
  const runner = createRunner([
    [
      'a.mjs',
      `import './b.mjs'; await new Promise(resolve => setImmediate(resolve)); export const a = 42;`,
    ],
    ['b.mjs', `import { a } from './a.mjs'; export const read = () => a;`],
    [
      'other.mjs',
      `import { read } from './b.mjs'; export const result = read();`,
    ],
  ]);

  const [, other] = await Promise.all([
    runner.run('a.mjs'),
    runner.run('other.mjs'),
  ]);
  expect(other).toMatchObject({ result: 42 });
});

test('waits for overlapping cycles entered through different modules', async () => {
  const runner = createRunner([
    [
      'a.mjs',
      `import './b.mjs'; await new Promise(resolve => setImmediate(resolve)); export const a = 42;`,
    ],
    ['b.mjs', `import { read } from './c.mjs'; export { read };`],
    [
      'c.mjs',
      `import { a } from './a.mjs'; import './d.mjs'; export const read = () => a;`,
    ],
    ['d.mjs', `import { read } from './b.mjs'; export { read };`],
  ]);

  const [, value] = await Promise.all([
    runner.run('a.mjs'),
    runner.run('d.mjs').then((mod) => (mod as { read(): number }).read()),
  ]);
  expect(value).toBe(42);
});

test('rejects every concurrent reader when a cycle fails and permits a retry', async () => {
  const externalId = externalModule(`
let attempts = 0;
export function check() {
  if (++attempts === 1) throw new Error('cycle failed');
}
`);
  const runner = createRunner([
    [
      'a.mjs',
      `import './b.mjs';
import { check } from ${JSON.stringify(externalId)};
check();
export const value = 42;`,
    ],
    [
      'b.mjs',
      `import { value } from './a.mjs'; export const read = () => value;`,
    ],
  ]);
  const results = await Promise.allSettled([
    runner.run('a.mjs'),
    runner.run('b.mjs'),
  ]);
  for (const result of results) {
    expect(result).toMatchObject({
      status: 'rejected',
      reason: { message: 'cycle failed' },
    });
  }
  const retry = (await runner.run('b.mjs')) as { read(): number };
  expect(retry.read()).toBe(42);
});

test('exposes namespace and hoisted function re-exports inside a cycle', async () => {
  const runner = createRunner([
    [
      'entry.mjs',
      `export * as ns from './b.mjs'; export { read } from './b.mjs';`,
    ],
    ['b.mjs', `import './c.mjs'; export function read() { return 42; }`],
    [
      'c.mjs',
      `import { ns, read } from './entry.mjs';
export const values = [ns.read(), read()];`,
    ],
  ]);

  await runner.run('entry.mjs');
  await expect(runner.run('c.mjs')).resolves.toMatchObject({
    values: [42, 42],
  });
});

test('preserves the temporal dead zone when a cycle reads an uninitialized binding', async () => {
  const runner = createRunner([
    ['a.mjs', `import './b.mjs'; export const value = 1;`],
    ['b.mjs', `import { value } from './a.mjs'; export const early = value;`],
  ]);

  await expect(runner.run('a.mjs')).rejects.toThrow(ReferenceError);
});

test('reports a missing static export in a cycle before executing its body', async () => {
  const stateKey = '__rsbuildTransformedEsmMissingCycleExecuted';
  const runner = createRunner([
    [
      'entry.mjs',
      `import './dependency.mjs';
export const present = true;`,
    ],
    [
      'dependency.mjs',
      `import { missing } from './entry.mjs';
globalThis[${JSON.stringify(stateKey)}] = true;
export const value = missing;`,
    ],
  ]);

  try {
    await expect(runner.run('entry.mjs')).rejects.toThrow(
      "does not provide an export named 'missing'",
    );
    expect((globalThis as TestNamespace)[stateKey]).toBeUndefined();
  } finally {
    delete (globalThis as TestNamespace)[stateKey];
  }
});

test('keeps direct external imports live and calls imported functions unbound', async () => {
  const externalId = externalModule(`
export let ready = false;
export function mark() { ready = true; }
export function receiver() { return this; }
`);
  const runner = createRunner([
    [
      'entry.mjs',
      `import { ready, mark, receiver } from ${JSON.stringify(externalId)};
export const read = () => ready;
export const update = () => {
  const before = ready;
  mark();
  return [before, ready, receiver(), receiver?.()];
};`,
    ],
  ]);

  const result = (await runner.run('entry.mjs')) as {
    read(): boolean;
    update(): unknown[];
  };
  expect(result.read()).toBe(false);
  expect(result.update()).toEqual([false, true, undefined, undefined]);
  expect(result.read()).toBe(true);
});

test('propagates live bindings through named, default, star and multilevel reexports', async () => {
  const externalId = externalModule(`
export let value = 0;
export function increment() { value += 1; }
`);
  const runner = createRunner([
    [
      'entry.mjs',
      `import current, { value, increment } from './bridge.mjs';
import { value as starValue } from './star.mjs';
export const update = () => {
  const before = [value, current, starValue];
  increment();
  return [before, value, current, starValue];
};`,
    ],
    [
      'bridge.mjs',
      `export { value, value as default, increment } from ${JSON.stringify(externalId)};`,
    ],
    ['star.mjs', `export * from './bridge.mjs';`],
  ]);

  const result = (await runner.run('entry.mjs')) as { update(): unknown[] };
  expect(result.update()).toEqual([[0, 0, 0], 1, 1, 1]);
  expect(result.update()).toEqual([[1, 1, 1], 2, 2, 2]);
});

test('omits ambiguous star exports while preserving explicit exports', async () => {
  const runner = createRunner([
    [
      'entry.mjs',
      `export * from './first.mjs';
export * from './first.mjs';
export * from './second.mjs';
export { overridden } from './first.mjs';`,
    ],
    [
      'first.mjs',
      `export const conflict = 'first';
export const firstOnly = 'first';
export const overridden = 'first';
export const repeated = 'first';`,
    ],
    [
      'second.mjs',
      `export const conflict = 'second';
export const overridden = 'second';
export const secondOnly = 'second';`,
    ],
    [
      'consumer.mjs',
      `import { conflict } from './entry.mjs';
export const value = conflict;`,
    ],
  ]);

  const namespace = (await runner.run('entry.mjs')) as TestNamespace;
  expect(namespace).toMatchObject({
    firstOnly: 'first',
    overridden: 'first',
    repeated: 'first',
    secondOnly: 'second',
  });
  expect(Object.hasOwn(namespace, 'conflict')).toBe(false);

  await expect(runner.run('consumer.mjs')).rejects.toMatchObject({
    message: `${color.dim('[rsbuild:runner]')} The requested module './entry.mjs' contains conflicting star exports for name 'conflict'`,
    name: 'SyntaxError',
  });
});

test('observes asynchronous external export updates', async () => {
  const externalId = externalModule(`
export let ready = false;
export async function markLater() {
  await Promise.resolve();
  ready = true;
}
`);
  const runner = createRunner([
    [
      'entry.mjs',
      `import { ready, markLater } from ${JSON.stringify(externalId)};
export const observe = async () => {
  const before = ready;
  await markLater();
  return [before, ready];
};`,
    ],
  ]);

  const result = (await runner.run('entry.mjs')) as {
    observe(): Promise<boolean[]>;
  };
  await expect(result.observe()).resolves.toEqual([false, true]);
});

test('shares live external bindings across importers and calls tags unbound', async () => {
  const externalId = externalModule(`
export let value = 0;
export function increment() { value += 1; }
export function tag() { return this; }
`);
  const runner = createRunner([
    [
      'entry.mjs',
      `import { read } from './reader.mjs';
import { update, readTagThis } from './writer.mjs';
export { read, update, readTagThis };`,
    ],
    [
      'reader.mjs',
      `import { value as current } from ${JSON.stringify(externalId)};
export const read = () => current;`,
    ],
    [
      'writer.mjs',
      `import { increment, tag } from ${JSON.stringify(externalId)};
export const update = () => increment();
export const readTagThis = () => tag\`value\`;`,
    ],
  ]);

  const result = (await runner.run('entry.mjs')) as {
    read(): number;
    update(): void;
    readTagThis(): unknown;
  };
  expect(result.read()).toBe(0);
  result.update();
  expect(result.read()).toBe(1);
  expect(result.readTagThis()).toBeUndefined();
});

test('preserves the native external namespace object', async () => {
  const externalId = externalModule(`export const value = 1;`);
  const runner = createRunner([
    [
      'entry.mjs',
      `import * as namespace from ${JSON.stringify(externalId)};
export { namespace };`,
    ],
  ]);
  const nativeNamespace = await import(externalId);

  const result = (await runner.run('entry.mjs')) as TestNamespace;
  expect(result.namespace).toBe(nativeNamespace);
});

test('reports missing static exports without rejecting namespace or dynamic imports', async () => {
  const externalId = externalModule(`export const present = 1;`);
  const missingRunner = createRunner([
    [
      'entry.mjs',
      `import { missing } from ${JSON.stringify(externalId)};
export const value = typeof missing;`,
    ],
  ]);

  await expect(missingRunner.run('entry.mjs')).rejects.toMatchObject({
    message: `${color.dim('[rsbuild:runner]')} The requested module '${externalId}' does not provide an export named 'missing'`,
    name: 'SyntaxError',
  });

  const namespaceRunner = createRunner([
    [
      'entry.mjs',
      `import * as namespace from ${JSON.stringify(externalId)};
export const staticMissing = namespace.missing;
export const dynamicMissing = () => import(${JSON.stringify(externalId)}).then((mod) => mod.missing);`,
    ],
  ]);
  const result = (await namespaceRunner.run('entry.mjs')) as {
    staticMissing: unknown;
    dynamicMissing(): Promise<unknown>;
  };
  expect(result.staticMissing).toBeUndefined();
  await expect(result.dynamicMissing()).resolves.toBeUndefined();

  const missingDefaultRunner = createRunner([
    [
      'entry.mjs',
      `import missingDefault from ${JSON.stringify(externalId)};
export const value = missingDefault;`,
    ],
  ]);
  await expect(missingDefaultRunner.run('entry.mjs')).rejects.toThrow(
    "does not provide an export named 'default'",
  );

  const nonBindingImports = createRunner([
    [
      'entry.mjs',
      `import ${JSON.stringify(externalId)};
export * from ${JSON.stringify(externalId)};
export const loaded = true;`,
    ],
  ]);
  await expect(nonBindingImports.run('entry.mjs')).resolves.toMatchObject({
    loaded: true,
    present: 1,
  });
});

test('provides Node import.meta metadata and Rsbuild unsupported-method errors', async () => {
  const moduleId = path.join(DEFAULT_DIST, 'nested', 'module.mjs');
  const runner = createRunner([
    ['entry.mjs', `export { meta, unsupported } from './nested/module.mjs';`],
    [
      'nested/module.mjs',
      `export const meta = {
  dirname: import.meta.dirname,
  filename: import.meta.filename,
  url: import.meta.url,
};
export const unsupported = () => import.meta.resolve('./dependency.mjs');`,
    ],
  ]);

  const result = (await runner.run('entry.mjs')) as {
    meta: unknown;
    unsupported(): never;
  };
  expect(result.meta).toEqual({
    dirname: path.dirname(moduleId),
    filename: moduleId,
    url: pathToFileURL(moduleId).href,
  });
  expect(() => result.unsupported()).toThrow(
    `${color.dim('[rsbuild:runner]')} import.meta.resolve() is not supported.`,
  );
});

test.each([
  ['glob', `import.meta.glob('./*.js')`],
  ['resolve', `import.meta.resolve('./dependency.mjs')`],
])('reports unsupported import.meta.%s()', async (method, expression) => {
  const runner = createRunner([
    ['entry.mjs', `${expression};\nexport const value = 1;`],
  ]);

  await expect(runner.run('entry.mjs')).rejects.toMatchObject({
    message: `${color.dim('[rsbuild:runner]')} import.meta.${method}() is not supported.`,
    name: 'Error',
  });
});

test('maps runtime errors to the original source location', async () => {
  const entryPath = path.join(DEFAULT_DIST, 'entry.mjs');
  const runner = createRunner([
    [
      'entry.mjs',
      `export const before = 1;
export function fail() {
  throw new Error('source map failure');
}
fail();`,
    ],
  ]);
  let runtimeError: unknown;

  try {
    await runner.run('entry.mjs');
  } catch (error) {
    runtimeError = error;
  }

  expect(runtimeError).toBeInstanceOf(Error);
  expect((runtimeError as Error).message).toBe('source map failure');
  expect((runtimeError as Error).stack).toContain(`at fail (${entryPath}:3:9)`);
});

test('evaluates bundle dependencies before later external dependencies', async () => {
  const stateKey = '__rsbuildTransformedEsmExternalOrder';
  const externalId = externalModule(`
const key = ${JSON.stringify(stateKey)};
if (globalThis[key] !== 'bundle') {
  throw new Error('bundle dependency was not evaluated first');
}
globalThis[key] += ':external';
`);
  const runner = createRunner([
    [
      'entry.mjs',
      `import './polyfill.mjs';
import ${JSON.stringify(externalId)};
export const order = globalThis[${JSON.stringify(stateKey)}];`,
    ],
    ['polyfill.mjs', `globalThis[${JSON.stringify(stateKey)}] = 'bundle';`],
  ]);

  try {
    await expect(runner.run('entry.mjs')).resolves.toMatchObject({
      order: 'bundle:external',
    });
  } finally {
    delete (globalThis as TestNamespace)[stateKey];
  }
});

test('retries a failed module and isolates separate runner graphs', async () => {
  const entryPath = path.join(DEFAULT_DIST, 'entry.mjs');
  let attempt = 0;
  const options = {
    dist: DEFAULT_DIST,
    isOutputFile: (fileName: string) => fileName === entryPath,
    readFileSync: () =>
      attempt++ === 0 ? 'export const = invalid;' : 'export const value = 1;',
  };
  const runner = new TransformedEsmRunner(options);

  await expect(runner.run('entry.mjs')).rejects.toBeInstanceOf(Error);
  await expect(runner.run('entry.mjs')).resolves.toMatchObject({ value: 1 });

  const other = createRunner([['entry.mjs', 'export const value = 2;']]);
  await expect(other.run('entry.mjs')).resolves.toMatchObject({ value: 2 });
  await expect(runner.run('../outside.mjs')).rejects.toThrow(
    'Bundle module is outside the output root',
  );
});

test('rewrites imported reads while preserving shadowing and property names', async () => {
  const runner = createRunner([
    ['dependency.mjs', `export const value = 7; export class Base {}`],
    [
      'entry.mjs',
      `import { value, Base } from './dependency.mjs';
export class Child extends Base { [value]() { return value; } }
export const object = { value, [value]: value };
export const parameter = (value) => ({ value });
export function defaults(input = value) { const value = 3; return [input, value]; }
export function hoisted() { const read = () => value; var value = 3; return read(); }
export function scopes() {
  const result = [];
  for (const value of [1, 2]) result.push(value);
  try { throw 4; } catch (value) { result.push(value); }
  { const value = 5; result.push(value); }
  result.push(value);
  return result;
}
export const { local, nested: [other], ...rest } = { local: value, nested: [2], extra: 3 };
export { value as "string name" };`,
    ],
  ]);
  const result = (await runner.run('entry.mjs')) as {
    object: unknown;
    parameter(value: number): { value: number };
    defaults(): number[];
    hoisted(): number;
    scopes(): number[];
    Child: new () => { 7(): number };
  };
  expect(result.object).toEqual({ value: 7, 7: 7 });
  expect(result.parameter(9)).toEqual({ value: 9 });
  expect(result.defaults()).toEqual([7, 3]);
  expect(result.hoisted()).toBe(3);
  expect(result.scopes()).toEqual([1, 2, 4, 5, 7]);
  expect(new result.Child()[7]()).toBe(7);
  expect(result).toMatchObject({
    local: 7,
    other: 2,
    rest: { extra: 3 },
    'string name': 7,
  });
});

test('exports only bindings from destructuring with imported keys and defaults', async () => {
  const runner = createRunner([
    ['dependency.mjs', "export const key = 'items', fallback = 7;"],
    [
      'entry.mjs',
      `import { key, fallback } from './dependency.mjs';
export const { [key]: [, first = fallback, ...tail], ...rest } =
  { items: [0, undefined, 2, 3], extra: 4 };`,
    ],
  ]);
  const result = (await runner.run('entry.mjs')) as TestNamespace;
  expect({ ...result }).toEqual({
    first: 7,
    tail: [2, 3],
    rest: { extra: 4 },
  });
});

test('preserves an imported __proto__ shorthand as an own property', async () => {
  const runner = createRunner([
    ['dependency.mjs', 'export const __proto__ = 42;'],
    [
      'entry.mjs',
      `import { __proto__ } from './dependency.mjs';
export const object = { __proto__ };`,
    ],
  ]);
  const { object } = (await runner.run('entry.mjs')) as TestNamespace;
  expect(Object.getOwnPropertyDescriptor(object, '__proto__')?.value).toBe(42);
});

test('avoids collisions with helpers and generated bindings', async () => {
  const runner = createRunner([
    [
      'entry.mjs',
      `export { value as beforeImport };
import { value } from './dependency.mjs';
const _rsbuild_runtime = 1;
const _rsbuild_import_namespace = 2;
const _rsbuild_default = 3;
export default [_rsbuild_runtime, _rsbuild_import_namespace, _rsbuild_default, value];
export function nested(_rsbuild_runtime2, _rsbuild_import_namespace2) {
  return [import.meta.url, import('./dependency.mjs'), value, _rsbuild_runtime2, _rsbuild_import_namespace2];
}`,
    ],
    ['dependency.mjs', 'export const value = 5;'],
  ]);
  const result = (await runner.run('entry.mjs')) as {
    beforeImport: number;
    default: number[];
    nested(a: number, b: number): [string, Promise<unknown>, ...number[]];
  };
  expect(result.beforeImport).toBe(5);
  expect(result.default).toEqual([1, 2, 3, 5]);
  const [url, imported, ...values] = result.nested(6, 7);
  expect(url).toBe(pathToFileURL(path.join(DEFAULT_DIST, 'entry.mjs')).href);
  await expect(imported).resolves.toMatchObject({ value: 5 });
  expect(values).toEqual([5, 6, 7]);
});

test.each([
  'function named() { return 42; }',
  'function /* (comment) */ () { return 42; }',
  'async function () { return 42; }',
  '() => 42',
  '((() => 42))',
  '(function named() { return 42; })',
])('supports default export %s', async (declaration) => {
  const runner = createRunner([['entry.mjs', `export default ${declaration}`]]);
  const result = (await runner.run('entry.mjs')) as {
    default(): number | Promise<number>;
  };
  expect(await result.default()).toBe(42);
});

test.each(['class Named {}', 'class {}'])(
  'supports default export %s',
  async (declaration) => {
    const runner = createRunner([
      ['entry.mjs', `export default ${declaration}`],
    ]);
    const result = (await runner.run('entry.mjs')) as {
      default: new () => object;
    };
    expect(new result.default()).toBeInstanceOf(result.default);
  },
);

test('hoists anonymous default functions across cyclic imports', async () => {
  const runner = createRunner([
    [
      'entry.mjs',
      `import { value } from './dependency.mjs'; export { value };
export default function /* ( */ * /* ) */ () { yield 42; }`,
    ],
    [
      'dependency.mjs',
      `import read from './entry.mjs'; export const value = read().next().value;`,
    ],
  ]);
  await expect(runner.run('entry.mjs')).resolves.toMatchObject({ value: 42 });
});

test('supports namespace reexports, parenthesized calls and unicode offsets', async () => {
  const runner = createRunner([
    [
      'entry.mjs',
      `#!/usr/bin/env node
const emoji = '😀';
import { receiver, tag, value as 值 } from './dependency.mjs';
export * as namespace from './dependency.mjs';
export const result = [emoji, 值, (receiver)(), (receiver)?.(), (tag)\`😀\`];`,
    ],
    [
      'dependency.mjs',
      `export const value = '你好';
export function receiver() { return this; }
export function tag() { return this; }`,
    ],
  ]);
  const result = (await runner.run('entry.mjs')) as {
    result: unknown[];
    namespace: { value: string };
  };
  expect(result.result).toEqual([
    '😀',
    '你好',
    undefined,
    undefined,
    undefined,
  ]);
  expect(result.namespace.value).toBe('你好');
});

test.each([
  `import value from './dependency.mjs' with { type: 'json' };`,
  `export { default } from './dependency.mjs' with { type: 'json' };`,
  `export * from './dependency.mjs' with { type: 'json' };`,
])('rejects unsupported attributes: %s', async (source) => {
  const runner = createRunner([['entry.mjs', source]]);
  await expect(runner.run('entry.mjs')).rejects.toThrow(
    'Import attributes are not supported',
  );
});

test.each(['value = 2', 'value++', '({ value } = {})', 'for (value of []) {}'])(
  'rejects writes to imported bindings: %s',
  async (write) => {
    const runner = createRunner([
      ['entry.mjs', `import { value } from './dependency.mjs'; ${write}`],
      ['dependency.mjs', 'export let value = 1;'],
    ]);
    await expect(runner.run('entry.mjs')).rejects.toThrow(
      "Cannot assign to import 'value'",
    );
  },
);

test('preserves ASI boundaries around removed imports and exports', async () => {
  const runner = createRunner([
    [
      'entry.mjs',
      `let value = 1
import './dependency.mjs'
(() => { value++; })()
export { value }
(() => { value++; })()
export * from './dependency.mjs'
(() => { value++; })()`,
    ],
    ['dependency.mjs', 'export const dependency = true;'],
  ]);
  await expect(runner.run('entry.mjs')).resolves.toMatchObject({
    value: 4,
    dependency: true,
  });
});

test.each(['inline', 'external'])(
  'composes %s bundle source maps',
  async (kind) => {
    const sourceMap = JSON.stringify({
      version: 3,
      sources: [path.join(DEFAULT_DIST, 'original.js')],
      sourcesContent: ['\n\nthrow new Error("mapped failure");'],
      names: [],
      mappings: 'AAEA', // cspell:ignore AAEA
    });
    const url =
      kind === 'inline'
        ? `data:application/json;base64,${Buffer.from(sourceMap).toString('base64')}`
        : 'entry.mjs.map';
    const runner = createRunner([
      [
        'entry.mjs',
        `throw new Error('mapped failure');\n//# sourceMappingURL=${url}`,
      ],
      ['entry.mjs.map', sourceMap],
    ]);
    let runtimeError: unknown;
    try {
      await runner.run('entry.mjs');
    } catch (error) {
      runtimeError = error;
    }
    expect(runtimeError).toBeInstanceOf(Error);
    expect((runtimeError as Error).stack).toContain(
      `${path.join(DEFAULT_DIST, 'original.js')}:3:7`,
    );
  },
);
