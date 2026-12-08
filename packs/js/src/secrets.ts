import type { Check, Finding, HookEvent } from '@vigia/contracts';

const CWE_HARDCODED = 'CWE-798' as const;

interface Pattern {
  rule: string;
  label: string;
  regex: RegExp;
  /** Environment variable suggested in the `fix`. */
  envVar: string;
}

/** Formats with a known prefix: recognized without looking at the variable name. */
const PATTERNS: readonly Pattern[] = [
  {
    rule: 'secret/aws-access-key',
    label: 'an AWS access key',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    envVar: 'AWS_ACCESS_KEY_ID',
  },
  {
    rule: 'secret/github-token',
    label: 'a GitHub token',
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/g,
    envVar: 'GITHUB_TOKEN',
  },
  {
    rule: 'secret/jwt',
    label: 'a JWT',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    envVar: 'API_TOKEN',
  },
];

const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;

const SENSITIVE_NAME = /(?:secret|token|passw(?:or)?d|pwd|api[_-]?key|private[_-]?key)/i;
/** `name = "value"`, `name: 'value'`, `"name": "value"`. */
const QUOTED_ASSIGNMENT = /([A-Za-z_$][\w$-]*)["']?\s*[:=]\s*(["'`])([^"'`\s]+)\2/g;
/** `NAME=value` from .env files or the shell. */
const ENV_ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^\s"'#]+)\s*$/;

/** Values that are documentation or filler, not secrets. */
const PLACEHOLDER =
  /example|x{4,}|changeme|placeholder|dummy|your[_-]|<[^>]*>|\$\{|\*{3,}|redacted|sample|process\.env/i;

const GENERIC_MIN_LENGTH = 12;
const GENERIC_MIN_ENTROPY = 3.5;
/** In documentation only a clearly random value counts. */
const DOCS_MIN_ENTROPY = 4;
/** A prefixed token that is filler (`ghp_xxxx…`) has very low entropy. */
const PATTERN_MIN_ENTROPY = 3;

const DOCS_FILE = /(?:\.md|\.mdx|\.example|\.sample|\.template)$/i;

/**
 * Secrets written in the code (F24): AWS, GitHub, JWT, private keys and high-entropy
 * assignments to sensitive variables. Works for any language.
 */
export const secretsCheck: Check = {
  id: 'secret',
  appliesTo: ['pre-edit', 'post-edit', 'pre-shell'],
  async run(event: HookEvent): Promise<Finding[]> {
    if (event.kind === 'pre-shell') return scanShellWrite(event.command ?? '');
    if (!event.content) return [];
    return scanSecrets(event.content, event.filePath ?? '');
  },
};

/** The command leaves something in a file: redirection, `tee`, cmdlets or code that writes. */
const WRITES_FILE = [
  /(?:^|[^<>=&-])\d?>>?\|?\s*(?!&|\/dev\/null|nul\b|\$null\b)["']?[^\s>&|=]/i,
  /(?:^|[|;&(]\s*)(?:sudo\s+)?(?:tee|set-content|add-content|out-file)\b/i,
  /\bsed\s[^|;]*-i\b/,
  /writeFile|appendFile|createWriteStream|write_text|write_bytes|WriteAll|AppendAll|open\([^)]*,\s*["'][wax]b?\+?["']/,
];

/** Writing a secret with `echo` or a heredoc is the same as writing it with the tool. */
export function scanShellWrite(command: string): Finding[] {
  if (!WRITES_FILE.some((re) => re.test(command))) return [];
  const text = command
    .replace(/\\(["'`])/g, '$1')
    .split('\\n')
    .join('\n')
    // A variable reference isn't the secret.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: it's the literal text that replaces the variable
    .replace(/\$(?:env:)?\{?[A-Za-z_]\w*\}?/g, '${VAR}');
  // `echo KEY=value >> .env`: each assignment on its own line.
  const assigned = text.match(/\b[A-Za-z_]\w*=[^\s"'<>|;&]+/g) ?? [];

  const found = new Map<string, Finding>();
  for (const { location: _, ...f } of scanSecrets([text, ...assigned].join('\n'), ''))
    found.set(f.ruleId, {
      ...f,
      message: 'The command writes a secret to a file. It would be exposed in the repo.',
    });
  return [...found.values()];
}

export function scanSecrets(content: string, file: string): Finding[] {
  const docs = DOCS_FILE.test(file);
  const findings: Finding[] = [];
  const lines = content.split(/\r?\n/);

  lines.forEach((text, i) => {
    const line = i + 1;
    const at = (rule: string, label: string, envVar: string): Finding =>
      finding(rule, label, envVar, file, line);

    if (PRIVATE_KEY.test(text)) {
      findings.push({
        ruleId: 'secret/private-key',
        severity: 'critical',
        cwe: CWE_HARDCODED,
        location: { file, line },
        message: `There's a private key written in ${file || 'the file'} (line ${line}). It would be exposed in the git history.`,
        fix: 'Keep the key in a file outside the repo, add it to .gitignore and read its path with process.env.PRIVATE_KEY_PATH.',
      });
      return;
    }

    let matched = false;
    for (const p of PATTERNS) {
      for (const m of text.matchAll(p.regex)) {
        if (isPlaceholder(m[0]) || entropy(m[0]) < PATTERN_MIN_ENTROPY) continue;
        findings.push(at(p.rule, p.label, p.envVar));
        matched = true;
        break;
      }
    }
    if (matched) return;

    for (const [name, value] of assignments(text)) {
      if (!SENSITIVE_NAME.test(name) || !looksSecret(value, docs)) continue;
      findings.push(at('secret/generic', `a secret in "${name}"`, toEnvVar(name)));
      break;
    }
  });
  return findings;
}

function* assignments(text: string): Generator<[string, string]> {
  for (const m of text.matchAll(QUOTED_ASSIGNMENT)) {
    if (m[1] && m[3]) yield [m[1], m[3]];
  }
  const env = ENV_ASSIGNMENT.exec(text);
  if (env?.[1] && env[2]) yield [env[1], env[2]];
}

function looksSecret(value: string, docs: boolean): boolean {
  if (value.length < GENERIC_MIN_LENGTH || isPlaceholder(value)) return false;
  return entropy(value) >= (docs ? DOCS_MIN_ENTROPY : GENERIC_MIN_ENTROPY);
}

function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value);
}

/** Shannon entropy in bits per character. */
export function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / value.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** `dbPassword` → `DB_PASSWORD`; `api-key` → `API_KEY`. */
export function toEnvVar(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

/** The message never includes the value: the text goes to the model and the log. */
function finding(rule: string, label: string, envVar: string, file: string, line: number): Finding {
  return {
    ruleId: rule,
    severity: 'critical',
    cwe: CWE_HARDCODED,
    location: { file, line },
    message: `Found ${label} in ${file || 'the file'} (line ${line}). A secret in the repo stays exposed in the history.`,
    fix: `Move the value to an environment variable and read it with process.env.${envVar}; add ${envVar} to .env.example without a value.`,
  };
}
