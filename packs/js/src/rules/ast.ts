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

/** Una regla: metadatos fijos y un visitor de oxc que reporta nodos. */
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
  /** Nombre local → módulo y export (`*` = el módulo entero). */
  bindings: Map<string, { module: string; name: string }>;
  /** Variables inicializadas con un texto constante: `const cmd = 'npm test'`. */
  constants: Set<string>;
  /** Variables inicializadas con algo leído de la red: `const code = await res.text()`. */
  network: Set<string>;
  report(rule: Rule, node: { start: number }): void;
}

type Wrapped = Expression | Argument | null | undefined;

/** Quita paréntesis y aserciones de TypeScript (`as`, `satisfies`, `!`). */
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

/** Texto que no depende de nada en tiempo de ejecución. */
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

/** Valor que puede venir de fuera: no es un texto constante ni otro literal. */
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

/** Texto construido en tiempo de ejecución: template con `${}` o concatenación con algo variable. */
export function isBuiltString(node: Wrapped, ctx: ScanContext): boolean {
  const n = unwrap(node);
  if (!n) return false;
  if (n.type === 'TemplateLiteral') return !isStaticString(n, ctx);
  if (n.type === 'BinaryExpression' && n.operator === '+')
    return stringParts(n).length > 0 && !isStaticString(n, ctx);
  return false;
}

/** Partes literales de un texto armado: quasis de un template o literales de una concatenación. */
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

/** Nombre de una propiedad accedida: `a.b` o `a['b']`. */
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
 * A qué export de qué módulo apunta lo que se llama: `exec` importado de `child_process`,
 * `cp.exec` con `cp = require('child_process')`, o `require('child_process').exec`.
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

/** El valor viene de la red: `await res.text()`, `fetch(url)`, `axios.get(url)` o una variable así. */
export function fromNetwork(node: Wrapped, ctx: ScanContext): boolean {
  const n = unwrap(node);
  if (!n) return false;
  if (n.type === 'Identifier') return ctx.network.has(n.name);
  return NETWORK.test(source(ctx, n));
}

/** Visitor que llena `bindings`, `constants` y `network`. Corre antes que las reglas. */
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

/** Une varios visitors: para cada tipo de nodo, llama a todos en orden. */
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
