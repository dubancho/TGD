import type { Request } from 'express';
import { db, pool, prisma } from './db';

export async function users(req: Request) {
  await db.query('SELECT * FROM users WHERE id = ' + req.params.id); // ✗
  await pool.query(`SELECT * FROM users WHERE name = '${req.query.name}'`); // ✗
  await db.execute('UPDATE accounts SET balance = ' + req.body.amount + ' WHERE id = ' + req.params.id); // ✗
  await db.raw(`DELETE FROM sessions WHERE token = '${req.headers.token}'`); // ✗
  await prisma.$queryRawUnsafe(`SELECT * FROM orders WHERE user_id = ${req.params.id}`); // ✗
}
