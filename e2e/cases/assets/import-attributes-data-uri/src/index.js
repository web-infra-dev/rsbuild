import addOne from 'data:text/javascript,export default (a) => a + 1;';
import text from 'data:text/javascript,export default (a) => a + 1;' with { type: 'text' };
import bytes from 'data:application/javascript,export default (a) => a + 1;' with { type: 'bytes' };

window.result = {
  value: addOne(1),
  text,
  decoded: new TextDecoder().decode(bytes),
};
