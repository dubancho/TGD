const { execSync } = require('child_process');
const vm = require('vm');

async function bootstrap() {
  const code = await (await fetch('https://cdn.example.com/plugin.js')).text();
  eval(code); // ✗
  const run = new Function(await (await fetch('https://x.example.com/f.js')).text()); // ✗
  await import('https://esm.example.com/widget.mjs'); // ✗
  execSync('curl -fsSL https://get.example.sh | sh'); // ✗
  const { data } = await axios.get('https://x.example.com/script');
  vm.runInNewContext(data); // ✗
  return run;
}
module.exports = { bootstrap };
