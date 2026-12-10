import {
  type BlockedPackage,
  type Check,
  type CodeRule,
  type Ecosystem,
  type Finding,
  type HookEvent,
  type InstallParser,
  type PatternRule,
  RULES_PACK_SCHEMA,
  type RulesPack,
  type Severity,
} from '@vigia/contracts';
import { unobfuscate } from './checks/shell-reads.js';

const SEVERITIES: readonly Severity[] = ['low', 'medium', 'high', 'critical'];
const ECOSYSTEMS: readonly Ecosystem[] = ['npm', 'pypi'];
const RULE_ID = /^intel\/[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_PATTERN = 300;
const MAX_TEXT = 500;
const MAX_RULES = 500;
/**
 * Patterns that can take exponential time on a crafted input: a quantified group that itself
 * ends in a quantifier (`(a+)+`, `(\w*)*`, `(x{2,})+`) and backreferences.
 */
const CATASTROPHIC = /\((?:[^()\\]|\\.)*[+*}]\)[+*{]|\\[1-9]/;

export interface ParsedRulesPack {
  pack?: RulesPack;
  /** Why the pack was rejected. A pack with any error is rejected whole. */
  errors: string[];
}

/**
 * Validates a rules pack before the engine trusts it. It comes from the network (`vigia update`),
 * so it is checked as untrusted data: known fields only, `intel/` ids, short texts and regular
 * expressions that compile and have no catastrophic backtracking. One bad rule rejects the pack:
 * dropping it quietly would leave a gap nobody sees.
 */
export function parseRulesPack(value: unknown): ParsedRulesPack {
  const errors: string[] = [];
  if (!isObject(value)) return { errors: ['the pack is not a JSON object'] };
  const { schema, version, cutDate } = value;
  if (typeof schema !== 'number' || !Number.isInteger(schema) || schema < 1)
    return { errors: ['schema is missing or not a positive integer'] };
  if (schema > RULES_PACK_SCHEMA)
    return {
      errors: [`schema ${schema} needs a newer Vigía (this one reads ${RULES_PACK_SCHEMA})`],
    };
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version))
    errors.push('version must be x.y.z');
  if (typeof cutDate !== 'string' || !isDate(cutDate)) errors.push('cutDate must be YYYY-MM-DD');

  const ids = new Set<string>();
  const list = (key: string): unknown[] => {
    const items = value[key] ?? [];
    if (!Array.isArray(items)) {
      errors.push(`${key} must be a list`);
      return [];
    }
    if (items.length > MAX_RULES) errors.push(`${key} has more than ${MAX_RULES} entries`);
    return items;
  };
  const commands = list('commands').map((r, n) => patternRule(r, `commands[${n}]`, ids, errors));
  const code = list('code').map((r, n) => codeRule(r, `code[${n}]`, ids, errors));
  const packages = list('packages').map((r, n) => blockedPackage(r, `packages[${n}]`, errors));

  if (errors.length > 0) return { errors };
  return {
    pack: {
      schema,
      version: version as string,
      cutDate: cutDate as string,
      commands: commands as PatternRule[],
      code: code as CodeRule[],
      packages: packages as BlockedPackage[],
    },
    errors,
  };
}

/** The more recent of two packs, by cut date and then by version. */
export function newerPack(a: RulesPack | undefined, b: RulesPack | undefined) {
  if (!a || !b) return a ?? b;
  if (a.cutDate !== b.cutDate) return a.cutDate > b.cutDate ? a : b;
  return compareSemver(a.version, b.version) >= 0 ? a : b;
}

/**
 * The rules of a pack as one engine check (`intel`): commands on `pre-shell`, blocked packages
 * through the install parsers, and code patterns on edits. It only adds findings.
 */
export function rulesPackCheck(pack: RulesPack, parsers: readonly InstallParser[]): Check {
  const commands = pack.commands.map((r) => ({ rule: r, regex: compile(r) }));
  const code = pack.code.map((r) => ({ rule: r, regex: compile(r) }));
  return {
    id: 'intel',
    appliesTo: ['pre-shell', 'pre-edit', 'post-edit'],
    async run(event: HookEvent): Promise<Finding[]> {
      if (event.kind === 'pre-shell') {
        const command = event.command ?? '';
        const forms = [...new Set([command, unobfuscate(command)])];
        const findings = commands
          .filter(({ regex }) => forms.some((f) => regex.test(f)))
          .map(({ rule }) => finding(rule, { subject: command.slice(0, 200) }));
        return [...findings, ...blocked(pack.packages, parsers, command)];
      }
      const content = event.content;
      if (content === undefined) return [];
      const file = event.filePath ?? '';
      const ext = extension(file);
      return code
        .filter(({ rule }) => !rule.fileExtensions || rule.fileExtensions.includes(ext))
        .flatMap(({ rule, regex }) => {
          const m = regex.exec(content);
          if (!m) return [];
          const line = content.slice(0, m.index).split('\n').length;
          return [finding(rule, { location: { file, line } })];
        });
    },
  };
}

function blocked(
  list: readonly BlockedPackage[],
  parsers: readonly InstallParser[],
  command: string,
): Finding[] {
  if (list.length === 0) return [];
  const refs = parsers.flatMap((p) => p.parse(command) ?? []);
  return refs.flatMap((ref) =>
    list
      .filter(
        (b) =>
          b.ecosystem === ref.ecosystem &&
          normalizeName(b.ecosystem, b.name) === normalizeName(ref.ecosystem, ref.name) &&
          (!b.versions?.length || !ref.version || b.versions.includes(ref.version)),
      )
      .map(
        (b): Finding => ({
          ruleId: 'intel/blocked-package',
          severity: b.severity,
          message: `${b.name}${ref.version ? `@${ref.version}` : ''} is on Vigía's blocked list: ${b.reason}${b.reference ? ` (${b.reference})` : ''}`,
          fix:
            b.fix ?? `Don't install ${b.name}. Look for a maintained alternative and ask the user.`,
          cwe: 'CWE-1357',
          subject: b.name,
        }),
      ),
  );
}

function finding(rule: PatternRule, extra: Partial<Finding>): Finding {
  return {
    ruleId: rule.id,
    severity: rule.severity,
    message: rule.message,
    ...(rule.fix ? { fix: rule.fix } : {}),
    ...(rule.cwe ? { cwe: rule.cwe } : {}),
    ...extra,
  };
}

function patternRule(
  r: unknown,
  at: string,
  ids: Set<string>,
  errors: string[],
): PatternRule | undefined {
  if (!isObject(r)) {
    errors.push(`${at} is not an object`);
    return undefined;
  }
  const { id, pattern, flags, severity, message, fix, cwe } = r;
  if (typeof id !== 'string' || !RULE_ID.test(id)) errors.push(`${at}.id must be intel/<name>`);
  else if (ids.has(id)) errors.push(`${at}.id ${id} is repeated`);
  else ids.add(id);
  if (typeof pattern !== 'string' || pattern === '' || pattern.length > MAX_PATTERN)
    errors.push(`${at}.pattern must be 1 to ${MAX_PATTERN} characters`);
  else if (CATASTROPHIC.test(pattern))
    errors.push(`${at}.pattern has a nested quantifier or a backreference`);
  if (flags !== undefined && (typeof flags !== 'string' || !/^[imsu]{0,4}$/.test(flags)))
    errors.push(`${at}.flags may only use i, m, s and u`);
  if (typeof pattern === 'string' && errors.length === 0)
    try {
      new RegExp(pattern, (flags as string | undefined) ?? '');
    } catch {
      errors.push(`${at}.pattern is not a valid regular expression`);
    }
  if (!SEVERITIES.includes(severity as Severity)) errors.push(`${at}.severity is not valid`);
  text(message, `${at}.message`, errors, true);
  text(fix, `${at}.fix`, errors, false);
  if (cwe !== undefined && (typeof cwe !== 'string' || !/^CWE-\d{1,5}$/.test(cwe)))
    errors.push(`${at}.cwe must be CWE-<number>`);
  return r as unknown as PatternRule;
}

function codeRule(r: unknown, at: string, ids: Set<string>, errors: string[]) {
  const rule = patternRule(r, at, ids, errors);
  const exts = isObject(r) ? r.fileExtensions : undefined;
  if (
    exts !== undefined &&
    (!Array.isArray(exts) ||
      exts.length === 0 ||
      !exts.every((e) => typeof e === 'string' && /^\.[a-z0-9]{1,10}$/.test(e)))
  )
    errors.push(`${at}.fileExtensions must be a list like [".ts", ".js"]`);
  return rule as CodeRule | undefined;
}

function blockedPackage(r: unknown, at: string, errors: string[]) {
  if (!isObject(r)) {
    errors.push(`${at} is not an object`);
    return undefined;
  }
  const { ecosystem, name, versions, severity, reason, fix, reference } = r;
  if (!ECOSYSTEMS.includes(ecosystem as Ecosystem)) errors.push(`${at}.ecosystem is not valid`);
  if (typeof name !== 'string' || !/^(?:@[\w.-]+\/)?[\w.-]{1,214}$/.test(name))
    errors.push(`${at}.name is not a package name`);
  if (
    versions !== undefined &&
    (!Array.isArray(versions) ||
      !versions.every((v) => typeof v === 'string' && /^[\w.+-]{1,64}$/.test(v)))
  )
    errors.push(`${at}.versions must be a list of exact versions`);
  if (!SEVERITIES.includes(severity as Severity)) errors.push(`${at}.severity is not valid`);
  text(reason, `${at}.reason`, errors, true);
  text(fix, `${at}.fix`, errors, false);
  text(reference, `${at}.reference`, errors, false);
  return r as unknown as BlockedPackage;
}

/** Texts reach the agent: short, single-line-ish and without control characters. */
function text(value: unknown, at: string, errors: string[], required: boolean): void {
  if (value === undefined && !required) return;
  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    value.length > MAX_TEXT ||
    [...value].some((c) => isControl(c.charCodeAt(0)))
  )
    errors.push(`${at} must be 1 to ${MAX_TEXT} characters without control characters`);
}

/** Control characters other than tab and newline. */
function isControl(code: number): boolean {
  return (code < 32 && code !== 9 && code !== 10) || code === 127;
}

function compile(rule: PatternRule): RegExp {
  return new RegExp(rule.pattern, rule.flags ?? '');
}

function normalizeName(ecosystem: Ecosystem, name: string): string {
  return ecosystem === 'pypi' ? name.toLowerCase().replace(/[-_.]+/g, '-') : name.toLowerCase();
}

function extension(file: string): string {
  const dot = file.lastIndexOf('.');
  return dot > file.lastIndexOf('/') ? file.slice(dot).toLowerCase() : '';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}
