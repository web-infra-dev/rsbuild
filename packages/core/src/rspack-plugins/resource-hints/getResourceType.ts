/**
 * This method is modified based on source found in
 * https://github.com/vuejs/preload-webpack-plugin/blob/master/src/lib/determine-as-value.js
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

import path from 'node:path';
import { URL } from 'node:url';
import {
  AUDIO_EXTENSIONS,
  FONT_EXTENSIONS,
  IMAGE_EXTENSIONS,
  TRACK_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from '../../constants';

export type ResourceType =
  | 'audio'
  | 'document'
  | 'embed'
  | 'fetch'
  | 'font'
  | 'image'
  | 'object'
  | 'script'
  | 'style'
  | 'track'
  | 'worker'
  | 'video';

let assetPathRegex: RegExp | undefined;

function getPathname(input: string): string {
  if (input.startsWith('https://') || input.startsWith('http://')) {
    return new URL(input).pathname;
  }

  // Match the path before any query or fragment. Explicit control character
  // ranges avoid the startup cost of parsing \p{Control}.
  // rslint-disable-next-line no-control-regex
  assetPathRegex ??= /^(?!\/\/|\s)[^:?#\\\x00-\x1F\x7F-\x9F]*\.\w+(?=[?#]|$)/;

  return (
    assetPathRegex.exec(input)?.[0] ??
    new URL(input, 'https://example.com').pathname
  );
}

export function getResourceType({
  href,
  file,
}: {
  href: string;
  file: string;
}): ResourceType {
  // Prefer the filename because publicPath may be malformed.
  // See https://github.com/vuejs/vue-cli/issues/5672
  const extension = path.extname(getPathname(file || href)).slice(1);

  if (!extension || extension === 'js') {
    return 'script';
  }

  if (extension === 'css') {
    return 'style';
  }

  if (IMAGE_EXTENSIONS.includes(extension)) {
    return 'image';
  }

  if (VIDEO_EXTENSIONS.includes(extension)) {
    return 'video';
  }

  if (AUDIO_EXTENSIONS.includes(extension)) {
    return 'audio';
  }

  if (FONT_EXTENSIONS.includes(extension)) {
    return 'font';
  }

  if (TRACK_EXTENSIONS.includes(extension)) {
    return 'track';
  }

  return 'script';
}
