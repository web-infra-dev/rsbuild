import inline from '@e2e/assets/circle.svg?inline&raw';
import url from '@e2e/assets/circle.svg?raw&url';
import markdown from './example.md?raw';
import value from './value.js';
import raw from './value.js?raw';
import Worker from './value.js?worker&raw';

window.result = {
  markdown,
  value,
  raw,
  inline,
  url,
  worker: typeof Worker,
};
