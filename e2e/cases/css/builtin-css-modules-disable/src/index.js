import styles from './style.module.css';
import inlineText from './style.module.css?inline';

window.styleExports = styles;
window.inlineText = inlineText;

const button = document.createElement('button');
button.className = 'button';
button.textContent = 'Button';
document.body.append(button);
