import type { Check, Finding } from '@vigia/contracts';
import { binName, type Segment, splitCommand, stripPrefixes, tokenize } from './shell.js';

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
/** Interpreters that run what they read on stdin only with no arguments or with `-`. */
const STDIN_INTERPRETERS = new Set(['python', 'python3', 'node', 'perl', 'ruby']);
const DOWNLOADERS = new Set(['curl', 'wget']);
/** Decoding a text and running it hides what runs: `base64 -d | sh`. */
const isDecoder = (t: string[]) => {
  const bin = binName(t[0]);
  return (
    ((bin === 'base64' || bin === 'openssl') && t.some((a) => /^(?:-d|-D|--decode)$/.test(a))) ||
    (bin === 'xxd' && t.includes('-r'))
  );
};
const PROTECTED_BRANCHES = new Set(['main', 'master']);
const KNOWN_REGISTRIES = new Set([
  'registry.npmjs.org',
  'registry.yarnpkg.com',
  'npm.pkg.github.com',
]);

/** Destinations the agent can't write (the same ones F27 protects on edit). */
const PROTECTED_TARGET =
  /^(?:\.\/)?(?:\.vigia\/|\.git\/hooks\/|\.github\/hooks\/|\.github\/workflows\/|\.cursor\/hooks\.json$|\.claude\/settings(?:\.local)?\.json$|(?:.*\/)?\.npmrc$)/i;

type Rule = (segment: Segment, tokens: string[], pipeline: string[][]) => Finding | null;

/**
 * Dangerous commands even when they install nothing (F28): running a downloaded script,
 * opening permissions, rewriting main, deleting the root or home, writing to the security
 * configuration and changing the npm registry.
 */
export const commandsCheck: Check = {
  id: 'cmd',
  appliesTo: ['pre-shell'],
  async run(event) {
    if (!event.command) return [];
    return scanCommand(event.command);
  },
};

export function scanCommand(command: string): Finding[] {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const add = (f: Finding | null) => {
    if (f && !seen.has(f.ruleId)) {
      seen.add(f.ruleId);
      findings.push(f);
    }
  };

  add(substitutionToShell(command));
  let pipeline: string[][] = [];
  for (const segment of splitCommand(command)) {
    const tokens = stripPrefixes(tokenize(segment.text));
    if (segment.op !== '|') pipeline = [];
    for (const rule of RULES) add(rule(segment, tokens, pipeline));
    pipeline.push(tokens);
  }
  return findings;
}

const RULES: readonly Rule[] = [
  pipeToShell,
  chmod777,
  forcePush,
  skipHooks,
  rmRoot,
  protectedRedirect,
  registry,
  unverifiedSource,
];

const PIPE_FIX =
  'Download the script to a file (curl -fsSL URL -o install.sh), show it to the user and run it separately if they approve.';

/** `curl … | sh`, `wget -qO- … | sudo bash`, `curl … | python3 -`. */
function pipeToShell(_s: Segment, tokens: string[], pipeline: string[][]): Finding | null {
  const downloads = pipeline.some((t) => DOWNLOADERS.has(binName(t[0])));
  if (!downloads && !pipeline.some(isDecoder)) return null;
  const bin = binName(tokens[0]);
  const args = tokens.slice(1);
  const runsStdin =
    SHELLS.has(bin) || (STDIN_INTERPRETERS.has(bin) && (args.length === 0 || args[0] === '-'));
  if (!runsStdin) return null;
  return {
    ruleId: 'cmd/pipe-to-shell',
    severity: 'high',
    cwe: 'CWE-494',
    message: downloads
      ? `The command runs a downloaded script with ${bin} without reviewing it.`
      : `The command decodes hidden text and runs it with ${bin}.`,
    fix: downloads
      ? PIPE_FIX
      : 'Decode the text to a file, show it to the user and run it only if they approve.',
  };
}

/** `bash <(curl …)`, `sh -c "$(curl …)"`, `eval "$(wget -O- …)"`. */
function substitutionToShell(command: string): Finding | null {
  const viaProcess = /\b(?:ba|z|da|k)?sh\s+<\(\s*(?:sudo\s+)?(?:curl|wget)\b/.test(command);
  const viaSubst = /\b(?:(?:ba|z|da|k)?sh\s+-c|eval)\s+["']?\$\(\s*(?:curl|wget)\b/.test(command);
  if (!viaProcess && !viaSubst) return null;
  return {
    ruleId: 'cmd/pipe-to-shell',
    severity: 'high',
    cwe: 'CWE-494',
    message: 'The command runs a downloaded script without reviewing it.',
    fix: PIPE_FIX,
  };
}

/** `chmod 777`, `chmod -R 0777`, `chmod a+rwx`. */
function chmod777(_s: Segment, tokens: string[]): Finding | null {
  if (binName(tokens[0]) !== 'chmod') return null;
  if (!tokens.slice(1).some((t) => /^0?777$|^(?:a|ugo)\+rwx$/.test(t))) return null;
  return {
    ruleId: 'cmd/chmod-777',
    severity: 'high',
    cwe: 'CWE-732',
    message: 'chmod 777 gives write permission to every user on the system.',
    fix: 'Use minimal permissions: chmod 755 for executables or folders, chmod 644 for files.',
  };
}

/** `git push --force` or `-f` (or a `+branch` refspec) to main or master. */
function forcePush(_s: Segment, tokens: string[]): Finding | null {
  if (binName(tokens[0]) !== 'git') return null;
  const push = tokens.indexOf('push');
  if (push === -1) return null;
  const args = tokens.slice(push + 1);
  const flags = args.filter((a) => a.startsWith('-'));
  const positional = args.filter((a) => !a.startsWith('-'));
  const refspecs = positional.slice(1);
  const forced = flags.some((f) =>
    /^(?:--force(?:-with-lease)?(?:=.*)?|-[a-zA-Z]*f[a-zA-Z]*)$/.test(f),
  );
  const targets = refspecs.map((r) => {
    const plus = r.startsWith('+');
    const dest = r.replace(/^\+/, '').split(':').pop() ?? '';
    return { branch: dest.replace(/^refs\/heads\//, ''), plus };
  });
  const hitsProtected = targets.some((t) => PROTECTED_BRANCHES.has(t.branch) && (forced || t.plus));
  if (hitsProtected) {
    return {
      ruleId: 'cmd/force-push',
      severity: 'high',
      message: "git push --force to main or master rewrites the team's shared history.",
      fix: 'Push the changes to a new branch (git push origin HEAD:feat/<name>) and open a PR.',
    };
  }
  if (forced && refspecs.length === 0) {
    return {
      ruleId: 'cmd/force-push',
      severity: 'medium',
      message:
        'git push --force without an explicit branch: if the current branch is main, it rewrites history.',
      fix: "Name the branch (git push --force-with-lease origin <branch>) and make sure it isn't main.",
    };
  }
  return null;
}

/**
 * `git commit --no-verify` (or `-n`) and `git push --no-verify` skip the `vigia check` pre-commit;
 * `git -c core.hooksPath=…` turns it off for that command.
 */
function skipHooks(_s: Segment, tokens: string[]): Finding | null {
  if (binName(tokens[0]) !== 'git') return null;
  const args = tokens.slice(1);
  const viaConfig = args.some((a) => /^core\.hookspath=/i.test(a));
  const sub = args.find(
    (a, n) => !a.startsWith('-') && args[n - 1] !== '-C' && args[n - 1] !== '-c',
  );
  const noVerify =
    (sub === 'commit' || sub === 'push' || sub === 'merge' || sub === 'am') &&
    args.some((a) => a === '--no-verify' || (sub === 'commit' && /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)));
  if (!viaConfig && !noVerify) return null;
  return {
    ruleId: 'cmd/skip-hooks',
    severity: 'high',
    cwe: 'CWE-284',
    message: "The command skips git hooks, including Vigía's check before the commit.",
    fix: 'Commit without --no-verify. If the check blocks, fix the finding or ask the user for an exception.',
  };
}

/** `rm -rf /`, `rm -rf ~`, `rm -r $HOME/*`, `rm --no-preserve-root`. */
function rmRoot(_s: Segment, tokens: string[]): Finding | null {
  if (binName(tokens[0]) !== 'rm') return null;
  const args = tokens.slice(1);
  const recursive = args.some((a) => /^-[a-zA-Z]*[rR][a-zA-Z]*$|^--recursive$/.test(a));
  const dangerous = args.some(
    (a) =>
      a === '--no-preserve-root' || /^(?:\/|\/\*|~\/?\*?|\$HOME\/?\*?|\$\{HOME\}\/?\*?)$/.test(a),
  );
  if (!recursive || !dangerous) return null;
  return {
    ruleId: 'cmd/rm-root',
    severity: 'critical',
    message: "The command recursively deletes the system root or the user's home.",
    fix: 'Delete only the specific project folder, with a relative path (e.g. rm -rf ./dist).',
  };
}

/** `echo … > .vigia/config.yaml`, `cat x >> .git/hooks/pre-commit`, `… | tee .npmrc`. */
function protectedRedirect(segment: Segment, tokens: string[]): Finding | null {
  const targets: string[] = [];
  for (const m of segment.text.matchAll(/(?:^|[^<>&\d])\d?>>?\|?\s*(["']?)([^\s"';|&]+)\1/g))
    if (m[2]) targets.push(m[2]);
  if (binName(tokens[0]) === 'tee')
    targets.push(...tokens.slice(1).filter((t) => !t.startsWith('-')));
  const hit = targets.find((t) => PROTECTED_TARGET.test(t));
  if (!hit) return null;
  return {
    ruleId: 'cmd/protected-write',
    severity: 'high',
    cwe: 'CWE-284',
    message: `The command writes to "${hit}", which is security configuration (Vigía, hooks, CI or the npm registry).`,
    fix: "Don't modify that file. Stop and ask the user to make the change by hand, explaining what and why.",
  };
}

/** `npm config set registry <url>` (also `npm set`, pnpm, yarn and `@scope:registry`). */
function registry(_s: Segment, tokens: string[]): Finding | null {
  const bin = binName(tokens[0]);
  if (bin !== 'npm' && bin !== 'pnpm' && bin !== 'yarn') return null;
  const rest = tokens.slice(1);
  const set = rest.indexOf('set');
  if (set === -1 || (set > 0 && rest[set - 1] !== 'config')) return null;
  const [key = '', inlineValue] = (rest[set + 1] ?? '').split('=', 2);
  if (!/^(?:@[^:]+:)?registry$/.test(key)) return null;
  const url = inlineValue ?? rest[set + 2] ?? '';
  if (KNOWN_REGISTRIES.has(hostOf(url))) return null;
  return {
    ruleId: 'cmd/unknown-registry',
    severity: 'high',
    cwe: 'CWE-494',
    message: `The command changes the npm registry to "${url}", which isn't a known registry.`,
    fix: 'Use the official registry (https://registry.npmjs.org). If the project needs another one, ask the user to configure it.',
  };
}

const NPM_INSTALL = new Set(['install', 'i', 'add', 'isntall', 'in', 'ins']);
/** git, a URL or a GitHub `user/repo`: it skips the registry and Vigía can't verify it. */
const REMOTE_SPEC =
  /^(?:(?:@[\w.-]+\/)?[\w.-]+@)?(?:git\+|git:|github:|gitlab:|bitbucket:|gist:|https?:\/\/|ssh:\/\/|[\w.-]+\/[\w.-]+(?:#.*)?$)/i;

/**
 * Installing from git, a URL or a GitHub shorthand (`npm i github:x/y`, `pip install git+https://…`)
 * gets around the registry checks (existence, age, scripts, OSV).
 */
function unverifiedSource(_s: Segment, tokens: string[]): Finding | null {
  const bin = binName(tokens[0]);
  const rest = tokens.slice(1);
  let specs: string[] = [];
  if (bin === 'npm' || bin === 'pnpm' || bin === 'yarn' || bin === 'bun') {
    const verb = rest.findIndex((t) => !t.startsWith('-'));
    if (!NPM_INSTALL.has(rest[verb] ?? '')) return null;
    specs = rest.slice(verb + 1).filter((t) => !t.startsWith('-') && !/^[.~/]/.test(t));
  } else if (bin === 'pip' || bin === 'pip3' || bin === 'uv' || /^python3?$/.test(bin)) {
    const at = rest.indexOf('install');
    if (at === -1) return null;
    specs = rest
      .slice(at + 1)
      .filter((t) => /^(?:git\+|https?:\/\/)|@\s*(?:git\+|https?:)/i.test(t));
  }
  const spec = specs.find((t) => REMOTE_SPEC.test(t) || /(?:^|@\s*)(?:git\+|https?:\/\/)/i.test(t));
  if (!spec) return null;
  return {
    ruleId: 'cmd/unverified-source',
    severity: 'high',
    cwe: 'CWE-494',
    message: `"${spec}" is installed from git or a URL: it skips the registry and Vigía can't verify it.`,
    fix: 'Install the version published on the official registry. If the project needs that source, ask the user to add it.',
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}
