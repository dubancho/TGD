import type { Request } from 'express';
import { db, pool, sql, prisma } from './db';

const LIST_USERS = 'SELECT * FROM users ORDER BY ' + 'created_at DESC';

export async function users(req: Request) {
  await db.query('SELECT * FROM users WHERE id = $1', [req.params.id]);
  await pool.execute('SELECT * FROM users WHERE name = ?', [req.query.name]);
  await db.query(sql`SELECT * FROM users WHERE id = ${req.params.id}`);
  await db.query(LIST_USERS);
  await db.query(`SELECT count(*) FROM users`);
  await prisma.$queryRaw`SELECT * FROM orders WHERE user_id = ${req.params.id}`;
  await graphql.query(`{ user(id: "${req.params.id}") { name } }`);
  console.log('total: ' + req.params.id);
}
