// Regla js/sql-concat sobre el AST de oxc-parser (nativo, ESTree).
import { parseSync } from 'oxc-parser';
import { readFileSync } from 'node:fs';

const METHODS = new Set(['query', 'execute']);
const isStr = (n) =>
  (n.type === 'Literal' && typeof n.value === 'string') ||
  (n.type === 'TemplateLiteral' && n.expressions.length === 0);

function leaves(node, out = []) {
  if (node.type === 'ParenthesizedExpression') return leaves(node.expression, out);
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    leaves(node.left, out);
    leaves(node.right, out);
  } else out.push(node);
  return out;
}

function unsafe(arg) {
  if (!arg) return false;
  if (arg.type === 'TemplateLiteral') return arg.expressions.length > 0;
  if (arg.type === 'BinaryExpression' && arg.operator === '+') {
    const ls = leaves(arg);
    return ls.some(isStr) && ls.some((n) => !isStr(n));
  }
  return false;
}

function lineOf(code, offset) {
  let line = 1;
  for (let i = 0; i < offset; i++) if (code.charCodeAt(i) === 10) line++;
  return line;
}

export function scan(code, file) {
  const { program } = parseSync(file, code);
  const hits = [];
  const stack = [program];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const n of node) stack.push(n);
      continue;
    }
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'MemberExpression' &&
      !node.callee.computed &&
      METHODS.has(node.callee.property.name) &&
      unsafe(node.arguments[0])
    ) {
      hits.push(node.start);
    }
    for (const k in node) {
      if (k === 'parent') continue;
      const v = node[k];
      if (v && typeof v === 'object') stack.push(v);
    }
  }
  return hits.map((o) => lineOf(code, o)).sort((a, b) => a - b);
}

if (import.meta.main && process.argv[2]) {
  const f = process.argv[2];
  console.log(JSON.stringify(scan(readFileSync(f, 'utf8'), f)));
}
