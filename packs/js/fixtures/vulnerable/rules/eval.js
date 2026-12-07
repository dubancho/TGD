const vm = require('node:vm');

function calc(expr, req) {
  const result = eval(expr); // ✗
  const fn = new Function('a', 'b', req.body.code); // ✗
  setTimeout('refresh(' + req.query.id + ')', 1000); // ✗
  vm.runInNewContext(req.body.script, {}); // ✗
  return [result, fn];
}
module.exports = { calc };
