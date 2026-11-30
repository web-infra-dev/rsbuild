import './style.css';
import { title as singular } from './style.module.css';
import { title as plural } from './style.modules.css';

document.body.innerHTML = `
  <p class="title">Global</p>
  <p class="${singular}">Singular</p>
  <p class="${plural}">Plural</p>
`;
