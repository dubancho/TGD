const serialize = require('node-serialize');
const qs = require('qs');

function load(req, cache) {
  const session = JSON.parse(req.cookies.session);
  const out = serialize.serialize({ ok: true });
  const query = qs.parse(req.url.split('?')[1]);
  const cached = cache.unserialize(req.body.key);
  return { session, out, query, cached };
}
module.exports = { load };
