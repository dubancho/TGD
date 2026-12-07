const serialize = require('node-serialize');
const { unserialize } = require('node-serialize');
import { deserialize } from 'serialize-to-js';

function load(req) {
  const session = serialize.unserialize(req.cookies.session); // ✗
  const prefs = unserialize(Buffer.from(req.body.prefs, 'base64').toString()); // ✗
  const state = deserialize(req.body.state); // ✗
  return { session, prefs, state };
}
module.exports = { load };
