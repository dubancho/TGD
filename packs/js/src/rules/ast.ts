import type { Finding } from '@vigia/contracts';
import type {
  Argument,
  BindingPattern,
  CallExpression,
  Expression,
  Node,
  PropertyKey,
  VisitorObject,
} from 'oxc-parser';

/** A rule: fixed metadata and an oxc visitor that reports nodes. */
export interface Rule {
  id: `js/${string}`;
  severity: Finding['severity'];
  cwe: `CWE-${number}`;
  message: string;
  fix: string;
  visitor(ctx: ScanContext): VisitorObject;
}

export interface ScanContext {
  code: string;
  /** Local name → module and export (`*` = the whole module). */
  bindings: Map<string, { module: string; name: string }>;
  /** Variables initialized with a constant string: `const cmd = 'npm test'`. */
  constants: Set<string>;
  /** Variables initialized with something read from the network: `const code = await res.text()`. */
  network: Set<string>;
  report(rule: Rule, node: { start: number }): void;
}

type Wrapped = Expression | Argument | null | undefined;

/** Removes parentheses and TypeScript assertions (`as`, `satisfies`, `!`). */
export function unwrap(node: Wrapped): Wrapped {
  let n = node;
  while (
    n &&
    (n.type === 'ParenthesizedExpression' ||
      n.type === 'TSAsExpression' ||
      n.type === 'TSSatisfiesExpression' ||
      n.type === 'TSNonNullExpression')
  )
    n = n.expression;
  return n;
}

export function isStringLiteral(node: Wrapped): node is Extract<Expression, { value: string }> {
  return node?.type === 'Literal' && typeof node.value === 'string';
}

/** Text that doesn't depend on anything at runtime. */
export function isStaticString(node: Wrapped, ctx: ScanContext): boolean {
  const n = unwrap(node);
  if (!n) return false;
  if (isStringLiteral(n)) return true;
  if (n.type === 'TemplateLiteral') return n.expressions.every((e) => isStaticString(e, ctx));
  if (n.type === 'BinaryExpression' && n.operator === '+')
    return isStaticString(n.left, ctx) && isStaticString(n.right, ctx);
  if (n.type === 'Identifier') return ctx.constants.has(n.name);
  return false;
}

/** A value that may come from outside: not a constant string or another literal. */
export function isDynamic(node: Wrapped, ctx: ScanContext): boolean {
  const n = unwrap(node);
  if (!n || n.type === 'SpreadElement') return false;
  if (
    n.type === 'Literal' ||
    n.type === 'ArrowFunctionExpression' ||
    n.type === 'FunctionExpression'
  )
    return false;
  return !isStaticString(n, ctx);
}

/** Text built at runtime: a template with `${}` or a concatenation with something variable. */
export function isBuiltString(node: Wrapped, ctx: ScanContext): boolean {
  const n = unwrap(node);
  if (!n) return false;
  if (n.type === 'TemplateLiteral') return !isStaticString(n, ctx);
  if (n.type === 'BinaryExpression' && n.operator === '+')
    return stringParts(n).length > 0 && !isStaticString(n, ctx);
  return false;
}

/** Literal parts of a built string: template quasis or the literals of a concatenation. */
export function stringParts(node: Wrapped): string[] {
  const n = unwrap(node);
  if (!n) return [];
  if (isStringLiteral(n)) return [n.value];
  if (n.type === 'TemplateLiteral') return n.quasis.map((q) => q.value.cooked ?? q.value.raw);
  if (n.type === 'BinaryExpression' && n.operator === '+')
    return [...stringParts(n.left), ...stringParts(n.right)];
  return [];
}

export function source(ctx: ScanContext, node: { start: number; end: number }): string {
  return ctx.code.slice(node.start, node.end);
}

export function propertyName(key: PropertyKey | null | undefined): string | undefined {
  if (!key) return undefined;
  if (key.type === 'Identifier') return key.name;
  return key.type === 'Literal' && typeof key.value === 'string' ? key.value : undefined;
}

/** Name of an accessed property: `a.b` or `a['b']`. */
export function memberName(node: Wrapped): string | undefined {
  const n = unwrap(node);
  if (n?.type !== 'MemberExpression') return undefined;
  if (!n.computed) return n.property.type === 'Identifier' ? n.property.name : undefined;
  return isStringLiteral(n.property) ? n.property.value : undefined;
}

const normalizeModule = (m: string) => m.replace(/^node:/, '');

/** `require('x')` → `x`. */
export function requiredModule(node: Wrapped): string | undefined {
  const n = unwrap(node);
  if (n?.type !== 'CallExpression') return undefined;
  if (n.callee.type !== 'Identifier' || n.callee.name !== 'require') return undefined;
  const arg = n.arguments[0];
  return isStringLiteral(arg) ? normalizeModule(arg.value) : undefined;
}

/**
 * Which export of which module a call points to: `exec` imported from `child_process`,
 * `cp.exec` with `cp = require('child_process')`, or `require('child_process').exec`.
 */
export function resolveCallee(
  call: { callee: Expression },
  ctx: ScanContext,
): { module: string; name: string } | undefined {
  const callee = unwrap(call.callee);
  if (callee?.type === 'Identifier') {
    const b = ctx.bindings.get(callee.name);
    return b && b.name !== '*' ? b : b ? { module: b.module, name: 'default' } : undefined;
  }
  if (callee?.type === 'MemberExpression') {
    const name = memberName(callee);
    if (!name) return undefined;
    const obj = unwrap(callee.object);
    if (obj?.type === 'Identifier') {
      const b = ctx.bindings.get(obj.name);
      if (b && (b.name === '*' || b.name === 'default')) return { module: b.module, name };
    }
    const required = requiredModule(obj);
    if (required) return { module: required, name };
  }
  return undefined;
}

const NETWORK =
  /\b(?:fetch|axios(?:\.(?:get|post|request))?|got|request|needle|superagent)\s*\(|\.text\s*\(\s*\)|https?\.get\s*\(/;

/** The value comes from the network: `await res.text()`, `fetch(url)`, `axios.get(url)` or a variable like that. */
export function fromNetwork(node: Wrapped, ctx: ScanContext): boolean {
  const n = unwrap(node);
  if (!n) return false;
  if (n.type === 'Identifier') return ctx.network.has(n.name);
  return NETWORK.test(source(ctx, n));
}

/** Visitor that fills `bindings`, `constants` and `network`. Runs before the rules. */
export function bindingsVisitor(ctx: ScanContext): VisitorObject {
  const bindPattern = (id: BindingPattern, module: string) => {
    if (id.type === 'Identifier') ctx.bindings.set(id.name, { module, name: '*' });
    if (id.type === 'ObjectPattern') {
      for (const p of id.properties) {
        if (p.type !== 'Property') continue;
        const name = propertyName(p.key);
        const local = p.value.type === 'Identifier' ? p.value.name : undefined;
        if (name && local) ctx.bindings.set(local, { module, name });
      }
    }
  };
  return {
    ImportDeclaration(node) {
      const module = normalizeModule(node.source.value);
      for (const s of node.specifiers) {
        if (s.type === 'ImportSpecifier') {
          const name =
            s.imported.type === 'Identifier' ? s.imported.name : String(s.imported.value);
          ctx.bindings.set(s.local.name, { module, name });
        } else ctx.bindings.set(s.local.name, { module, name: '*' });
      }
    },
    VariableDeclarator(node) {
      const module = requiredModule(node.init);
      if (module) return bindPattern(node.id, module);
      if (!node.init) return;
      if (node.id.type === 'Identifier' && isStaticString(node.init, ctx))
        ctx.constants.add(node.id.name);
      // `const code = await res.text()` o `const { data } = await axios.get(url)`
      else if (fromNetwork(node.init, ctx))
        for (const name of boundNames(node.id)) ctx.network.add(name);
    },
  };
}

function boundNames(id: BindingPattern): string[] {
  if (id.type === 'Identifier') return [id.name];
  if (id.type === 'AssignmentPattern') return boundNames(id.left);
  if (id.type === 'ArrayPattern')
    return id.elements.flatMap((e) => (e && e.type !== 'RestElement' ? boundNames(e) : []));
  return id.properties.flatMap((p) => (p.type === 'Property' ? boundNames(p.value) : []));
}

/** Combines several visitors: for each node type, calls them all in order. */
export function mergeVisitors(visitors: VisitorObject[]): VisitorObject {
  const merged: Record<string, (node: Node) => void> = {};
  for (const v of visitors) {
    for (const [key, fn] of Object.entries(v) as [string, (node: Node) => void][]) {
      const prev = merged[key];
      merged[key] = prev
        ? (node) => {
            prev(node);
            fn(node);
          }
        : fn;
    }
  }
  return merged as VisitorObject;
}

export type { CallExpression };
