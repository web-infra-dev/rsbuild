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

type ChunkHintType = Exclude<ResourceHintsIncludeType, 'all-assets'>;
type ChunkHintsCache = Map<ChunkHintType, Set<string> | ChunkHint[]>;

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
  includeType: ChunkHintType,
  HTMLCount: number,
  isDev: boolean,
): Set<string> | ChunkHint[] {
  const chunks = extractChunks(compilation, includeType);
  if (HTMLCount === 1) {
    // A single page needs only the files, not the chunks they belong to.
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

function collectHintFiles(
  options: ResourceHintsOptions,
  compilation: Compilation,
  data: HtmlRspackPlugin.BeforeAssetTagGenerationData,
  HTMLCount: number,
  isDev: boolean,
  chunkHintsCache?: ChunkHintsCache,
): string[] {
  if (options.type === 'all-assets') {
    // Linked legal comments are emitted as separate *.LICENSE.txt assets and
    // should not be hinted.
    return getAssetNames(compilation).filter(
      (file) => !file.endsWith('.LICENSE.txt') && shouldHintFile(file, isDev),
    );
  }

  const type = options.type ?? 'async-chunks';
  let chunkHints = chunkHintsCache?.get(type);
  if (!chunkHints) {
    chunkHints = collectChunkHints(compilation, type, HTMLCount, isDev);
    chunkHintsCache?.set(type, chunkHints);
  }

  if (chunkHints instanceof Set) {
    return [...chunkHints];
  }

  const uniqueFiles = new Set<string>();
  for (const { entryNames, files } of chunkHints) {
    if (doesChunkBelongToHtml(entryNames, data)) {
      for (const file of files) {
        uniqueFiles.add(file);
      }
    }
  }
  return [...uniqueFiles];
}

function generateLinks(
  options: ResourceHintsOptions,
  type: LinkType,
  compilation: Compilation,
  data: HtmlRspackPlugin.BeforeAssetTagGenerationData,
  HTMLCount: number,
  isDev: boolean,
  chunkHintsCache?: ChunkHintsCache,
): ResourceHint[] {
  const files = collectHintFiles(
    options,
    compilation,
    data,
    HTMLCount,
    isDev,
    chunkHintsCache,
  );
  const filteredFiles = applyFilter(files, options.include, options.exclude);

  // Sort to ensure the output is predictable.
  const sortedFilteredFiles = filteredFiles.sort();
  const links: ResourceHint[] = [];
  const { publicPath, crossOriginLoading } = compilation.outputOptions;

  for (const file of sortedFilteredFiles) {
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

  HTMLCount: number;

  isDev: boolean;

  getHTMLPlugin: () => typeof HtmlRspackPlugin;

  constructor(
    options: ResourceHintsInputOptions,
    type: LinkType,
    HTMLCount: number,
    isDev: boolean,
    getHTMLPlugin: () => typeof HtmlRspackPlugin,
  ) {
    this.options = castArray(options).map((option) => ({
      ...defaultOptions,
      ...option,
    }));
    this.type = type;
    this.HTMLCount = HTMLCount;
    this.isDev = isDev;
    this.getHTMLPlugin = getHTMLPlugin;
  }

  apply(compiler: Compiler): void {
    compiler.hooks.compilation.tap(this.name, (compilation) => {
      const pluginHooks = this.getHTMLPlugin().getCompilationHooks(compilation);
      const pluginName = `HTML${upperFirst(this.type)}Plugin`;
      // Share chunk reads across pages and options with the same include type.
      const chunkHintsCache: ChunkHintsCache | undefined =
        this.HTMLCount === 1 && this.options.length === 1
          ? undefined
          : new Map();

      pluginHooks.beforeAssetTagGeneration.tap(pluginName, (data) => {
        this.resourceHints = this.options.map((option) => ({
          links: generateLinks(
            option,
            this.type,
            compilation,
            data,
            this.HTMLCount,
            this.isDev,
            chunkHintsCache,
          ),
          dedupe: option.dedupe !== false,
        }));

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
