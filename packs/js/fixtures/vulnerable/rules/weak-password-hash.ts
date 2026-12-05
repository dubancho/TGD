import crypto, { createHash } from 'node:crypto';
import md5 from 'md5';
import CryptoJS from 'crypto-js';

export function store(user: { password: string; email: string }) {
  const a = crypto.createHash('md5').update(user.password).digest('hex'); // ✗
  const h = createHash('sha1');
  h.update(user.password); // ✗
  const b = md5(user.password); // ✗
  const c = CryptoJS.SHA1(user.password).toString(); // ✗
  const passwordHash = createHash('md5').update(user.email + user.password).digest('hex'); // ✗
  return [a, b, c, passwordHash];
}
