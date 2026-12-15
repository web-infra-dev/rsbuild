import './page.css';
import card from './components/card.css';
import title from './title.scoped.css';
import text from './title.scoped.css?inline';
import badge from './badge.module.css';

document.body.className = [card.card, title.title, badge.badge].join(' ');
document.body.textContent = text;
