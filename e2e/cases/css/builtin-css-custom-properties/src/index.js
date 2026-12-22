import theme from './theme.module.css';
import label from './label.module.css';

document.body.className = theme.theme;
document.body.innerHTML = `<span class="${label.label}">Label</span>`;
