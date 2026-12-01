import './base.scss';
import styles from './title.module.scss';
import inlineStyle from './override.sass?inline';

document.body.innerHTML = `<h1 id="title" class="${styles.title}">Sass</h1>`;
window.inlineStyle = inlineStyle;
