const vm = require('node:vm');
const script = new vm.Script('globalThis.ready = true');

function parse(text, page, context) {
  const data = JSON.parse(text);
  setTimeout(() => refresh(data.id), 1000);
  setInterval(tick, 500);
  const evaluated = page.evaluate(() => document.title);
  const globalObj = Function('return this')();
  script.runInContext(context);
  return [data, evaluated, globalObj];
}
module.exports = { parse };
