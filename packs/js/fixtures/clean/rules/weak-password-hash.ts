import { createHash, scryptSync } from 'node:crypto';
import bcrypt from 'bcrypt';
import md5 from 'md5';

export async function store(user: { password: string }, file: Buffer, url: string) {
  const etag = createHash('md5').update(file).digest('hex');
  const cacheKey = md5(url);
  const hashed = await bcrypt.hash(user.password, 12);
  const derived = scryptSync(user.password, 'salt', 64);
  const strong = createHash('sha256').update(file).digest('hex');
  return [etag, cacheKey, hashed, derived, strong];
}
