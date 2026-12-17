import './button.global.module.css';
import styles from './card.css';
import text from './theme.global.css?inline';

document.body.className = ['button', styles.card].join(' ');
document.body.textContent = text;
