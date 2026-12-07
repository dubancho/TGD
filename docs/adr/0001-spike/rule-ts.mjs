// Regla js/sql-concat sobre el AST del compilador de TypeScript 5.
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const METHODS = new Set(['query', 'execute']);

function leaves(node, out = []) {
  if (ts.isParenthesizedExpression(node)) return leaves(node.expression, out);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    leaves(node.left, out);
    leaves(node.right, out);
  } else out.push(node);
  return out;
}

function unsafe(arg) {
  if (!arg) return false;
  if (ts.isTemplateExpression(arg)) return arg.templateSpans.length > 0;
  if (ts.isBinaryExpression(arg) && arg.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const ls = leaves(arg);
    const lit = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
    return ls.some(lit) && ls.some((n) => !lit(n));
  }
  return false;
}

export function scan(code, file) {
  const kind = /\.tsx?$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, kind);
  const lines = [];
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      METHODS.has(node.expression.name.text) &&
      unsafe(node.arguments[0])
    ) {
      lines.push(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

if (import.meta.main && process.argv[2]) {
  const f = process.argv[2];
  console.log(JSON.stringify(scan(readFileSync(f, 'utf8'), f)));
}
