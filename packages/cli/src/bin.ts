#!/usr/bin/env node
import { createRequire } from 'node:module';
import {
  check,
  installHook,
  parseCheckArgs,
  renderAnnotations,
  renderCheck,
} from './commands/check.js';
import { hook, readStdin } from './commands/hook.js';
import { init, parseInitArgs, renderInit } from './commands/init.js';
import { parseReportArgs, report } from './commands/report.js';
import { update } from './commands/update.js';
import { loadConfig } from './config.js';
import { rulesAgeWarning } from './freshness.js';
import { loadRules } from './rules.js';

const [command, ...args] = process.argv.slice(2);
const commands = ['init', 'hook', 'check', 'report', 'update', 'override'];

/** `dist/bin.js` → `package.json`, both in the workspace and in the published package. */
const { version, vigia: build } = createRequire(import.meta.url)('../package.json') as {
  version: string;
  /** Written by `pnpm release:pack`: the date the rules in this build were cut. */
  vigia?: { rulesDate?: string };
};

/** Old rules don't block anything: a person sees the warning in `check` and `report`. */
async function freshnessNote(cwd: string): Promise<string> {
  const { config } = await loadConfig(cwd);
  const rules = await loadRules(cwd);
  const lines = [
    rulesAgeWarning(rules.latest?.cutDate ?? build?.rulesDate, config.rules.maxAgeDays),
    rules.warning && `Vigía: ${rules.warning}.`,
  ].filter(Boolean);
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

const HELP = `Vigía ${version}: security your AI agent can't skip.

Usage: vigia <command> [options]

Commands:
  init [--ide <copilot|cursor|claude-code>]   Set up Vigía, the TGD templates and the IDE hooks
  hook <ide> <event>                          Check one agent action (called by the IDE hooks)
  check [--ci [--base <ref>]]                 Check staged files, or the branch diff in CI
  check --install-hook                        Install the git pre-commit hook
  report [--session <id>] [--since <date>] [--json]
                                              Summarize what was blocked
  update                                      Download the latest rules pack (@vigia-tgd/rules)

Options:
  -h, --help       Show this help
  -v, --version    Show the version

Docs: https://github.com/dubancho/TGD#readme
`;

async function main(): Promise<number> {
  if (command === '--version' || command === '-v') {
    console.log(version);
    return 0;
  }
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(HELP);
    return 0;
  }
  if (!commands.includes(command)) {
    console.error(`vigia: unknown command "${command}".\n\n${HELP}`);
    return 1;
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
    const options = parseReportArgs(args, process.cwd());
    process.stdout.write(await report(options));
    if (!options.json) process.stdout.write(await freshnessNote(options.cwd));
    return 0;
  }
  if (command === 'update') {
    const registryUrl = process.env.VIGIA_NPM_REGISTRY_URL;
    const result = await update({ cwd: process.cwd(), ...(registryUrl ? { registryUrl } : {}) });
    console.log(result.message);
    // Without network the project keeps working with the rules it has: it isn't an error.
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
    // Inside GitHub Actions, each finding also becomes an annotation on the PR line (F31).
    if (parsed.ci && process.env.GITHUB_ACTIONS === 'true')
      process.stdout.write(renderAnnotations(result));
    process.stdout.write(renderCheck(result));
    process.stdout.write(await freshnessNote(parsed.cwd));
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
