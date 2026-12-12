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

function someChunkEntryName(
  chunk: Chunk,
  match: (name: string) => boolean,
  rootNames?: Map<ChunkGroup, string>,
): boolean {
  const visited = new Set<ChunkGroup>();

  function visit(group: ChunkGroup): boolean {
    const cachedName = rootNames?.get(group);
    if (cachedName !== undefined) {
      return match(cachedName);
    }

    // Parent groups may be shared or cyclic.
    if (visited.has(group)) {
      return false;
    }
    visited.add(group);

    const parents = group.getParents();
    if (parents.length) {
      return parents.some(visit);
    }

    const { name } = group;
    if (!name) {
      return false;
    }
    rootNames?.set(group, name);
    return match(name);
  }

  for (const group of chunk.groupsIterable) {
    if (visit(group)) {
      return true;
    }
  }
  return false;
}

export function recursiveChunkEntryNames(
  chunk: Chunk,
  rootNames?: Map<ChunkGroup, string>,
): string[] {
  const names = new Set<string>();
  someChunkEntryName(
    chunk,
    (name) => {
      names.add(name);
      return false;
    },
    rootNames,
  );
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

  return someChunkEntryName(
    chunk,
    (name) => isChunksFiltered(name, options?.chunks, options?.excludeChunks),
    rootNames,
  );
}
