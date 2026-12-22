import React from 'react';
import { createRoot } from 'react-dom/client';
import parent from './parent.module.css';
import child from './child.module.css';

function Child() {
  return <span className={child.label}>Label</span>;
}

function Parent() {
  return (
    <section className={parent.panel}>
      <Child />
    </section>
  );
}

createRoot(document.getElementById('root')).render(<Parent />);
