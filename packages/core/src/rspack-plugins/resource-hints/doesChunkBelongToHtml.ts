/**
 * This method is modified based on source found in
 * https://github.com/vuejs/preload-webpack-plugin/blob/master/src/lib/does-chunk-belong-to-html.js
 *
 * Copyright 2018 Google Inc.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { Chunk, ChunkGroup, Compilation } from '@rspack/core';
import type { HtmlRspackPlugin, ResourceHintsOptions } from '../../types';

interface DoesChunkBelongToHtmlOptions {
  chunk: Chunk;
  compilation?: Compilation;
  htmlPluginData: HtmlRspackPlugin.BeforeAssetTagGenerationData;
  rootNames?: Map<ChunkGroup, string>;
  pluginOptions?: ResourceHintsOptions;
}

function recursiveChunkGroup(
  chunkGroup: ChunkGroup,
  visited: Set<ChunkGroup>,
  names: Set<string>,
  rootNames?: Map<ChunkGroup, string>,
): void {
  const cachedName = rootNames?.get(chunkGroup);
  if (cachedName !== undefined) {
    names.add(cachedName);
    return;
  }

  // Check shared ancestors and circular references only once per chunk.
  if (visited.has(chunkGroup)) {
    return;
  }
  visited.add(chunkGroup);

  const parents = chunkGroup.getParents();
  if (!parents.length) {
    const { name } = chunkGroup;
    if (name) {
      rootNames?.set(chunkGroup, name);
      names.add(name);
    }
    return;
  }

  for (const parent of parents) {
    recursiveChunkGroup(parent, visited, names, rootNames);
  }
}

export function recursiveChunkEntryNames(
  chunk: Chunk,
  rootNames?: Map<ChunkGroup, string>,
): string[] {
  const names = new Set<string>();
  const visited = new Set<ChunkGroup>();

  for (const chunkGroup of chunk.groupsIterable) {
    recursiveChunkGroup(chunkGroup, visited, names, rootNames);
  }

  return [...names];
}

// modified from html-rspack-plugin/index.js `filterChunks`
function isChunksFiltered(
  chunkName: string,
  includeChunks?: string[] | 'all',
  excludeChunks?: string[],
): boolean {
  // Skip if the chunks should be filtered and the given chunk was not added explicity
  if (Array.isArray(includeChunks) && includeChunks.indexOf(chunkName) === -1) {
    return false;
  }
  // Skip if the chunks should be filtered and the given chunk was excluded explicity
  if (Array.isArray(excludeChunks) && excludeChunks.indexOf(chunkName) !== -1) {
    return false;
  }
  // Add otherwise
  return true;
}

export function doesChunkBelongToHtml({
  chunk,
  htmlPluginData,
  rootNames,
}: DoesChunkBelongToHtmlOptions): boolean {
  const { options } = htmlPluginData.plugin;

  // find the chunk belongs
  const chunkNames = recursiveChunkEntryNames(chunk, rootNames);

  return chunkNames.some((chunkName) =>
    isChunksFiltered(chunkName, options?.chunks, options?.excludeChunks),
  );
}
