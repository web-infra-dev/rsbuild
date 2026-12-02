import './style.css';
import cssText from './style.css?inline';
import styles from './style.module.css';

document.body.className = styles.title;
document.body.textContent = cssText;
