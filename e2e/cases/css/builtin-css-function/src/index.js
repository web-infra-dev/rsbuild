import child from './child.module.css';
import fn from './fn.module.css';

const wrapper = document.createElement('div');
wrapper.className = fn.wrapper;

const label = document.createElement('span');
label.className = child.label;
label.textContent = 'Label';

wrapper.append(label);
document.body.append(wrapper);
