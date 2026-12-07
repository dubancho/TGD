import { exec, execFile, spawn } from 'node:child_process';
import type { Request } from 'express';

const BUILD = 'npm run build';

export function deploy(req: Request, db: { exec(sql: string): void }) {
  exec('git status');
  exec(BUILD);
  execFile('git', ['checkout', req.body.branch]);
  spawn('convert', [req.query.file as string, 'out.png']);
  db.exec(`VACUUM ${req.body.table}`);
  /regex/.exec(req.body.text);
}
