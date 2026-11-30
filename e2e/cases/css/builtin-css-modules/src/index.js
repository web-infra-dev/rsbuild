import './style.css';
import singular from './style.module.css';
import plural from './style.modules.css';

document.body.innerHTML = `
  <p class="title">Global</p>
  <p class="${singular.title}">Singular</p>
  <p class="${plural.title}">Plural</p>
`;
