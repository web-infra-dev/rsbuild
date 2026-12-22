import child from './child.module.css';
import parent from './parent.module.css';

const layout = document.createElement('section');
layout.className = parent.layout;

const item = document.createElement('div');
item.className = child.item;
item.textContent = 'Right';

layout.append(item);
document.body.append(layout);
