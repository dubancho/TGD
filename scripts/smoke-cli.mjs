// Installs the packed `@vigia-tgd/cli` package in an empty project, the way a user would, and runs it.
// Run `pnpm release:pack` first.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const release = join(dirname(fileURLToPath(import.meta.url)), '../packages/cli/release');
const dir = mkdtempSync(join(tmpdir(), 'vigia-smoke-'));
const run = (cmd, args, input) =>
  execFileSync(cmd, args, {
    cwd: dir,
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'],
  });

try {
  run('npm', ['pack', release, '--pack-destination', dir, '--silent']);
  const tarball = readdirSync(dir).find((f) => f.endsWith('.tgz'));
  run('npm', ['init', '-y']);
  run('npm', ['install', '--no-audit', '--no-fund', join(dir, tarball)]);
  const bin = join(dir, 'node_modules/.bin/vigia');
  console.log(`vigia --version: ${run(bin, ['--version']).trim()}`);
  run(bin, ['--help']);
  // A read of .env must be denied without network: it exercises the adapter, the engine and the
  // packs bundled in the CLI.
  const event = JSON.stringify({
    session_id: 'smoke',
    cwd: dir,
    hook_event_name: 'PreToolUse',
    tool_name: 'Read',
    tool_input: { file_path: join(dir, '.env') },
  });
  const out = run(bin, ['hook', 'claude-code', 'pre-read'], event);
  if (!out.includes('"permissionDecision":"deny"')) throw new Error(`expected deny, got: ${out}`);
  console.log('vigia hook: .env read denied');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
