import type { EncodedSourceMap } from '@jridgewell/remapping';
import { transformModule } from './esmRunnerPlugin';
import { color } from '../../helpers';

type Execute = (runtime: object) => Promise<void>;
const AsyncFunction = async function () {}.constructor as new (
  ...parameters: string[]
) => Execute;

const STRICT_MODE_PREFIX = '"use strict";\n';

const ASYNC_FUNCTION_BODY_LINE_OFFSET = (() => {
  const marker = '/* module-runner-body */';
  // rslint-disable-next-line @typescript-eslint/no-implied-eval
  const source = new AsyncFunction(marker).toString();
  return source.slice(0, source.indexOf(marker)).split('\n').length - 1;
})();

const appendSourceMetadata = (
  code: string,
  sourceMap: EncodedSourceMap,
  moduleId: string,
): string => {
  const executable = `${STRICT_MODE_PREFIX}${code.trimEnd()}`;
  const sourceUrl = `//# sourceURL=${moduleId}`;
  const encoded = Buffer.from(JSON.stringify(sourceMap)).toString('base64');
  // Keep the complete directive out of Rsbuild's own bundled source so source
  // map scanners do not mistake this template for the bundle's map.
  const sourceMappingUrl = `sourceMapping${String.fromCharCode(85, 82, 76)}`;
  return `${executable}\n${sourceUrl}\n//# ${sourceMappingUrl}=data:application/json;base64,${encoded}`;
};

export const compileModule = async (
  moduleId: string,
  source: string,
  inputMap?: string,
): Promise<{ execute: Execute; sourceMap: EncodedSourceMap }> => {
  try {
    const { code, map, runtime } = transformModule(source, moduleId);
    // SWC emits v3 maps when sourceMap is enabled.
    let sourceMap = map as EncodedSourceMap;
    if (inputMap) {
      const { default: remapping } = await import(
        /* rspackChunkName: "remapping" */ '@jridgewell/remapping'
      );
      sourceMap = remapping(
        [sourceMap, inputMap],
        () => null,
      ) as EncodedSourceMap;
    }
    sourceMap.mappings = `${';'.repeat(ASYNC_FUNCTION_BODY_LINE_OFFSET + 1)}${sourceMap.mappings}`;
    const body = appendSourceMetadata(code, sourceMap, moduleId);
    // rslint-disable-next-line @typescript-eslint/no-implied-eval
    const execute = new AsyncFunction(runtime, body);
    return { execute, sourceMap };
  } catch (error) {
    const reason = error instanceof Error ? `: ${error.message}` : '';
    throw new Error(
      `${color.dim('[rsbuild:runner]')} Failed to transform ${moduleId} for the module runner with SWC Next${reason}`,
      { cause: error },
    );
  }
};
