const { execSync } = require('child_process');

async function load() {
  const res = await fetch('https://api.example.com/config');
  const config = await res.json();
  const widget = await import('./widget.mjs');
  execSync('curl -fsSL -o install.sh https://get.example.sh');
  const lazy = await import(`./locales/${config.lang}.js`);
  return { config, widget, lazy };
}
module.exports = { load };
