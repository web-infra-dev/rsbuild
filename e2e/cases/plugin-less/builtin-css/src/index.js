import './base.less';
import styles from './title.module.less';
import inlineStyle from './override.less?inline';

document.body.innerHTML = `<h1 id="title" class="${styles.title}">Less</h1>`;
window.inlineStyle = inlineStyle;
