import small from '@e2e/assets/icon.png?url';
import './index.css';

document.addEventListener('click', () => {
  import(/* rspackChunkName: "foo" */ './async');
});

console.log(small);
