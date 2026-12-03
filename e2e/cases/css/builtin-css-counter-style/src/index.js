import counter from './counter.module.css';
import list from './list.module.css';

const wrapper = document.createElement('div');
wrapper.className = counter.wrapper;

const ul = document.createElement('ul');
ul.className = list.list;

const li = document.createElement('li');
li.textContent = 'Item';

ul.append(li);
wrapper.append(ul);
document.body.append(wrapper);
