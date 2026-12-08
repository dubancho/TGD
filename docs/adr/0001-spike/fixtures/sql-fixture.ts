// POS = must be flagged; NEG = must not be flagged.
declare const db: any, pool: any, conn: any, client: any, connection: any, req: any;
declare const id: string, name: string, b: string, c: string, msg: string, n: number, cb: any;

export async function cases() {
  db.query("SELECT * FROM users WHERE id = " + id); // POS 1
  pool.query(`SELECT * FROM users WHERE name = '${name}'`); // POS 2
  conn.execute("DELETE FROM t WHERE id=" + req.params.id + ";"); // POS 3
  await client.query('UPDATE a SET b = ' + b + ' WHERE c = ' + c); // POS 4
  connection.execute(`INSERT INTO logs VALUES (${msg})`, cb); // POS 5
  db.query("SELECT * FROM users WHERE id = $1", [id]); // NEG 6
  db.query(`SELECT * FROM users`); // NEG 7
  db.query('SELECT 1'); // NEG 8
  pool.execute('SELECT * FROM t WHERE id = ?', [id]); // NEG 9
  console.log("total: " + n); // NEG 10
  db.query("SELECT * FROM t " + "ORDER BY id"); // NEG 11 (solo literales)
}
