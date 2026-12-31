/// <reference types="@rsbuild/core/types" />

import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(createElement(App));
}

const events = document.createElement('div');
events.id = 'events';
document.body.append(events);

if (import.meta.webpackHot) {
  import.meta.webpackHot.on('rsbuild:ws:connect', () =>
    events.append('connected '),
  );
  import.meta.webpackHot.on('rsbuild:ws:disconnect', () =>
    events.append('disconnected '),
  );
}
