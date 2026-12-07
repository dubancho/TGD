import type { Check, Finding, HookEvent } from '@vigia/contracts';
import { parseSync, Visitor } from 'oxc-parser';
import { bindingsVisitor, mergeVisitors, type Rule, type ScanContext } from './ast.js';
import { commandInjection } from './command-injection.js';
import { evalRule } from './eval.js';
import { remoteCode } from './remote-code.js';
import { sqlConcat } from './sql-concat.js';
import { tlsDisabled } from './tls-disabled.js';
import { unsafeDeserialization } from './unsafe-deserialization.js';
import { weakPasswordHash } from './weak-password-hash.js';
import { xss } from './xss.js';

export type { Rule } from './ast.js';

/** Las 8 reglas de código JS/TS (F25). El motor sale del ADR 0001: AST de oxc-parser. */
export const JS_RULES: readonly Rule[] = [
  sqlConcat,
  evalRule,
  xss,
  commandInjection,
  unsafeDeserialization,
  tlsDisabled,
  weakPasswordHash,
  remoteCode,
];

const LANG: Record<string, 'js' | 'jsx' | 'ts' | 'tsx'> = {
  js: 'jsx',
  jsx: 'jsx',
  mjs: 'jsx',
  cjs: 'jsx',
  ts: 'ts',
  mts: 'ts',
  cts: 'ts',
  tsx: 'tsx',
};

/** Extensión que atiende el pack; `.d.ts` no tiene código ejecutable. */
export function langOf(file: string): 'js' | 'jsx' | 'ts' | 'tsx' | undefined {
  if (/\.d\.[cm]?ts$/i.test(file)) return undefined;
  return LANG[/\.([a-z]+)$/i.exec(file)?.[1]?.toLowerCase() ?? ''];
}

/**
 * Corre las reglas sobre un archivo. Un solo parseo y un solo recorrido para todas.
 * `js/remote-code` es más específica: en su línea no se repiten `js/eval` ni `js/command-injection`.
 */
export function scanCode(code: string, file: string, rules: readonly Rule[] = JS_RULES): Finding[] {
  const lang = langOf(file);
  if (!lang) return [];
  const { program } = parseSync(file, code, { lang, sourceType: 'unambiguous' });

  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const lineOf = (offset: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((lineStarts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const hits = new Map<string, Finding>();
  const ctx: ScanContext = {
    code,
    bindings: new Map(),
    constants: new Set(),
    network: new Set(),
    report(rule, node) {
      const line = lineOf(node.start);
      const key = `${rule.id}:${line}`;
      if (hits.has(key)) return;
      hits.set(key, {
        ruleId: rule.id,
        severity: rule.severity,
        cwe: rule.cwe,
        location: { file, line },
        message: `${rule.message} (${file || 'archivo'}:${line})`,
        fix: rule.fix,
      });
    },
  };
  new Visitor(mergeVisitors([bindingsVisitor(ctx), ...rules.map((r) => r.visitor(ctx))])).visit(
    program,
  );

  const findings = [...hits.values()];
  const remoteLines = new Set(
    findings.filter((f) => f.ruleId === 'js/remote-code').map((f) => f.location?.line),
  );
  return findings
    .filter(
      (f) =>
        !(
          remoteLines.has(f.location?.line) &&
          (f.ruleId === 'js/eval' || f.ruleId === 'js/command-injection')
        ),
    )
    .sort((a, b) => (a.location?.line ?? 0) - (b.location?.line ?? 0));
}

/** Check del pack: corre al editar (y antes, si el IDE manda el contenido nuevo). */
export const codeCheck: Check = {
  id: 'js',
  appliesTo: ['pre-edit', 'post-edit'],
  fileExtensions: Object.keys(LANG).map((ext) => `.${ext}`),
  async run(event: HookEvent): Promise<Finding[]> {
    if (!event.content || !event.filePath) return [];
    return scanCode(event.content, event.filePath);
  },
};
