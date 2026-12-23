import inline from '@e2e/assets/circle.svg?inline&raw';
import url from '@e2e/assets/circle.svg?raw&url';
import markdown from './example.md?raw';
import value from './value.js';
import raw from './value.js?raw';
import rawByQuery from './value.js?raw=1';
import worker from './value.js?worker&raw';

window.result = {
  markdown,
  value,
  raw,
  rawByQuery,
  inline,
  url,
  worker,
  pngUrl: new URL('@e2e/assets/icon.png?raw', import.meta.url).href,
  svgUrl: new URL('@e2e/assets/circle.svg?raw', import.meta.url).href,
};
