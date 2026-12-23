import png from '@e2e/assets/icon.png' with { type: 'bytes' };

window.png = png;
window.script = import('./value.ts', {
  with: { type: 'bytes' },
}).then((mod) => mod.default);
