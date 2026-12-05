import cp, { exec } from 'node:child_process';
import type { Request } from 'express';

const { execSync: run } = require('child_process');

export function deploy(req: Request) {
  exec(`git checkout ${req.body.branch}`); // ✗
  cp.execSync('convert ' + req.query.file + ' out.png'); // ✗
  run(req.body.command); // ✗
  require('child_process').exec('ping -c 1 ' + req.query.host); // ✗
}
