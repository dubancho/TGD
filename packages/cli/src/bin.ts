#!/usr/bin/env node
import { check, installHook, parseCheckArgs, renderCheck } from './commands/check.js';
import { hook, readStdin } from './commands/hook.js';
import { init, parseInitArgs, renderInit } from './commands/init.js';
import { parseReportArgs, report } from './commands/report.js';

const [command, ...args] = process.argv.slice(2);
const commands = ['init', 'hook', 'check', 'report', 'override'];

async function main(): Promise<number> {
  if (!command || !commands.includes(command)) {
    console.error(`Uso: vigia <${commands.join(' | ')}>`);
    return command ? 1 : 0;
  }
  if (command === 'init') {
    process.stdout.write(renderInit(await init(parseInitArgs(args, process.cwd()))));
    return 0;
  }
  if (command === 'hook') {
    const [ide = '', kind = ''] = args;
    const out = await hook(ide, kind, await readStdin(), process.cwd());
    process.stdout.write(out.stdout);
    process.stderr.write(out.stderr);
    return out.exitCode;
  }
  if (command === 'report') {
    process.stdout.write(await report(parseReportArgs(args, process.cwd())));
    return 0;
  }
  if (command === 'check') {
    const parsed = parseCheckArgs(args, process.cwd());
    if (parsed.mode === 'install-hook') {
      const { path, changed } = await installHook(parsed.cwd);
      console.log(
        changed ? `pre-commit hook ready at ${path}` : `The hook already calls vigia: ${path}`,
      );
      return 0;
    }
    const result = await check(parsed);
    process.stdout.write(renderCheck(result));
    return result.blocked ? 1 : 0;
  }
  console.error(`vigia ${command}: not implemented yet (see the roadmap).`);
  return 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`vigia: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  },
);
