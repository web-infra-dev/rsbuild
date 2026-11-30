import './style.css';
import text from './style.css' with { type: 'text' };
import raw from './style.css?raw';

window.cssSources = [raw, text];
window.assetURL = new URL('./asset.css', import.meta.url).href;
