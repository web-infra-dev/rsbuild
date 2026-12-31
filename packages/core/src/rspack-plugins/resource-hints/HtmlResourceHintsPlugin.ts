/**
 * This method is modified based on source found in
 * https://github.com/vuejs/preload-webpack-plugin/blob/master/src/index.js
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

import type {
  ChunkGroup,
  Compilation,
  Compiler,
  RspackPluginInstance,
} from '@rspack/core';
import { castArray, isFunction, upperFirst } from '../../helpers';
import { getAssetNames } from '../../helpers/compilation';
import { ensureAssetPrefix } from '../../helpers/url';
import type {
  HtmlRspackPlugin,
  ResourceHintsFilter,
  ResourceHintsFilterFn,
  ResourceHintsIncludeType,
  ResourceHintsOptions,
} from '../../types';
import {
  doesChunkBelongToHtml,
  recursiveChunkEntryNames,
} from './doesChunkBelongToHtml';
import { extractChunks } from './extractChunks';
import { getResourceType, type ResourceType } from './getResourceType';

const defaultOptions: ResourceHintsOptions = {
  type: 'async-chunks',
  dedupe: true,
};

type LinkType = 'preload' | 'prefetch';

type ResourceHintsInputOptions = ResourceHintsOptions | ResourceHintsOptions[];

interface Attributes {
  [attributeName: string]: string | boolean | null | undefined;
  href: string;
  rel: LinkType;
  as?: ResourceType;
  crossorigin?: string;
}

interface ResourceHint extends HtmlRspackPlugin.HtmlTagObject {
  attributes: Attributes;
}

interface ResourceHintGroup {
  links: ResourceHint[];
  dedupe: boolean;
}

interface ChunkHint {
  entryNames: string[];
  files: string[];
}

type ChunkHints = Set<string> | ChunkHint[];

const applyFilter = (
  files: string[],
  include?: ResourceHintsFilter,
  exclude?: ResourceHintsFilter,
) => {
  if (!include && !exclude) {
    return files;
  }

  const includeRegExp: RegExp[] = [];
  const excludeRegExp: RegExp[] = [];
  const includeFn: ResourceHintsFilterFn[] = [];
  const excludeFn: ResourceHintsFilterFn[] = [];

  if (include) {
    for (const item of castArray(include)) {
      if (typeof item === 'string') {
        includeRegExp.push(new RegExp(item));
      } else if (isFunction(item)) {
        includeFn.push(item);
      } else {
        includeRegExp.push(item);
      }
    }
  }
  if (exclude) {
    for (const item of castArray(exclude)) {
      if (typeof item === 'string') {
        excludeRegExp.push(new RegExp(item));
      } else if (isFunction(item)) {
        excludeFn.push(item);
      } else {
        excludeRegExp.push(item);
      }
    }
  }

  return files.filter((file) => {
    let includeMatched = false;

    for (const item of includeRegExp) {
      if (item.test(file)) {
        includeMatched = true;
      }
    }
    for (const item of includeFn) {
      if (item(file)) {
        includeMatched = true;
      }
    }

    // If there are include filters and no include filter is matched, skip the file
    const hasIncludeFilter = includeRegExp.length + includeFn.length > 0;
    if (hasIncludeFilter && !includeMatched) {
      return false;
    }

    for (const item of excludeRegExp) {
      if (item.test(file)) {
        return false;
      }
    }
    for (const item of excludeFn) {
      if (item(file)) {
        return false;
      }
    }
    return true;
  });
};

function filterResourceHints(
  resourceHints: ResourceHint[],
  scriptSources: ReadonlySet<string | boolean | null | undefined>,
): ResourceHint[] {
  return resourceHints.filter(
    (resourceHint) => !scriptSources.has(resourceHint.attributes.href),
  );
}

function mergeResourceHints(
  resourceHintGroups: ResourceHintGroup[],
  scripts: HtmlRspackPlugin.HtmlTagObject[],
): HtmlRspackPlugin.HtmlTagObject[] {
  const links: HtmlRspackPlugin.HtmlTagObject[] = [];
  // Each plugin instance generates hints for a single rel.
  const seen = new Set<string>();
  let scriptSources: Set<string | boolean | null | undefined> | undefined;

  for (const { links: groupLinks, dedupe } of resourceHintGroups) {
    let filteredLinks = groupLinks;

    if (dedupe) {
      scriptSources ??= new Set(scripts.map((script) => script.attributes.src));
      filteredLinks = filterResourceHints(groupLinks, scriptSources);
    }

    for (const link of filteredLinks) {
      const { href } = link.attributes;
      if (seen.has(href)) {
        continue;
      }

      seen.add(href);
      links.push(link);
    }
  }

  return links;
}

function shouldHintFile(file: string, isDev: boolean): boolean {
  return !file.endsWith('.map') && !(isDev && file.endsWith('.hot-update.js'));
}

function collectChunkHints(
  compilation: Compilation,
  includeType: Exclude<ResourceHintsIncludeType, 'all-assets'>,
  htmlCount: number,
  isDev: boolean,
): ChunkHints {
  const chunks = extractChunks(compilation, includeType);
  if (htmlCount === 1) {
    // A single page only needs the unique files across all chunks.
    const files = new Set<string>();
    const addFile = (file: string) => {
      if (shouldHintFile(file, isDev)) {
        files.add(file);
      }
    };
    for (const chunk of chunks) {
      chunk.files.forEach(addFile);
      chunk.auxiliaryFiles?.forEach(addFile);
    }
    return files;
  }

  const rootNames = new Map<ChunkGroup, string>();
  return chunks.map((chunk) => ({
    entryNames: recursiveChunkEntryNames(chunk, rootNames),
    files: [...chunk.files, ...(chunk.auxiliaryFiles ?? [])].filter((file) =>
      shouldHintFile(file, isDev),
    ),
  }));
}

function getPageFiles(
  hints: ChunkHint[],
  data: HtmlRspackPlugin.BeforeAssetTagGenerationData,
): string[] {
  const uniqueFiles = new Set<string>();
  for (const { entryNames, files } of hints) {
    if (doesChunkBelongToHtml(entryNames, data)) {
      for (const file of files) {
        uniqueFiles.add(file);
      }
    }
  }
  return [...uniqueFiles];
}

function generateLinks(
  files: string[],
  type: LinkType,
  compilation: Compilation,
): ResourceHint[] {
  const links: ResourceHint[] = [];
  const { publicPath, crossOriginLoading } = compilation.outputOptions;

  // Sort to ensure the output is predictable.
  for (const file of files.sort()) {
    const href = ensureAssetPrefix(file, publicPath);
    const attributes: Attributes = {
      href,
      rel: type,
    };

    if (type === 'preload') {
      // If we're preloading this resource (as opposed to prefetching),
      // then we need to set the 'as' attribute correctly.
      attributes.as = getResourceType({
        href,
        file,
      });

      // On the off chance that we have a cross-origin 'href' attribute,
      // set crossOrigin on the <link> to trigger CORS mode. Non-CORS
      // fonts can't be used.
      if (attributes.as === 'font') {
        attributes.crossorigin = '';
      }

      if (attributes.as === 'script' || attributes.as === 'style') {
        if (
          crossOriginLoading &&
          !(crossOriginLoading !== 'use-credentials' && publicPath === '/')
        ) {
          attributes.crossorigin =
            crossOriginLoading === 'anonymous' ? '' : crossOriginLoading;
        }
      }
    }

    links.push({
      tagName: 'link',
      attributes,
      voidTag: true,
      meta: {},
    });
  }

  return links;
}

export class HtmlResourceHintsPlugin implements RspackPluginInstance {
  readonly options: ResourceHintsOptions[];

  name = 'HtmlResourceHintsPlugin';

  resourceHints: ResourceHintGroup[] = [];

  type: LinkType;

  htmlCount: number;

  isDev: boolean;

  getHTMLPlugin: () => typeof HtmlRspackPlugin;

  constructor(
    options: ResourceHintsInputOptions,
    type: LinkType,
    htmlCount: number,
    isDev: boolean,
    getHTMLPlugin: () => typeof HtmlRspackPlugin,
  ) {
    this.options = castArray(options).map((option) => ({
      ...defaultOptions,
      ...option,
    }));
    this.type = type;
    this.htmlCount = htmlCount;
    this.isDev = isDev;
    this.getHTMLPlugin = getHTMLPlugin;
  }

  private collectHintFiles(
    compilation: Compilation,
    data: HtmlRspackPlugin.BeforeAssetTagGenerationData,
    type: ResourceHintsIncludeType = 'async-chunks',
    cache?: Map<ResourceHintsIncludeType, ChunkHints>,
  ): string[] {
    if (type === 'all-assets') {
      // Skip linked legal comments emitted as separate *.LICENSE.txt assets.
      return getAssetNames(compilation).filter(
        (file) =>
          !file.endsWith('.LICENSE.txt') && shouldHintFile(file, this.isDev),
      );
    }

    let hints = cache?.get(type);
    if (!hints) {
      hints = collectChunkHints(compilation, type, this.htmlCount, this.isDev);
      cache?.set(type, hints);
    }

    return hints instanceof Set ? [...hints] : getPageFiles(hints, data);
  }

  apply(compiler: Compiler): void {
    compiler.hooks.compilation.tap(this.name, (compilation) => {
      const pluginHooks = this.getHTMLPlugin().getCompilationHooks(compilation);
      const pluginName = `HTML${upperFirst(this.type)}Plugin`;
      // Share chunk reads across pages and rules with the same type.
      const cache =
        this.htmlCount === 1 && this.options.length === 1
          ? undefined
          : new Map<ResourceHintsIncludeType, ChunkHints>();

      pluginHooks.beforeAssetTagGeneration.tap(pluginName, (data) => {
        this.resourceHints = this.options.map(
          ({ type, include, exclude, dedupe }) => {
            const files = this.collectHintFiles(compilation, data, type, cache);
            const filtered = applyFilter(files, include, exclude);
            return {
              links: generateLinks(filtered, this.type, compilation),
              dedupe: dedupe !== false,
            };
          },
        );

        return data;
      });

      pluginHooks.alterAssetTags.tap(pluginName, (data) => {
        if (this.resourceHints.length) {
          data.assetTags.styles = [
            ...mergeResourceHints(this.resourceHints, data.assetTags.scripts),
            ...data.assetTags.styles,
          ];
        }
        return data;
      });
    });
  }
}
