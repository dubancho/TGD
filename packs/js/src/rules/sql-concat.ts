import { isBuiltString, isDynamic, memberName, type Rule, stringParts } from './ast.js';

const METHODS = new Set(['query', 'execute', 'raw']);
/** Prisma: aceptan cualquier texto, así que todo lo dinámico es inseguro. */
const UNSAFE_METHODS = new Set(['$queryRawUnsafe', '$executeRawUnsafe']);
const SQL =
  /\b(?:select|insert|update|delete|from|where|into|values|set|drop|create|alter|union|order\s+by|group\s+by|join)\b/i;

export const sqlConcat: Rule = {
  id: 'js/sql-concat',
  severity: 'high',
  cwe: 'CWE-89',
  message: 'La consulta SQL se arma concatenando valores: permite inyección SQL.',
  fix: "Usa parámetros: db.query('SELECT * FROM users WHERE id = $1', [id]) (? en MySQL), o el tag sql`` de tu librería.",
  visitor: (ctx) => ({
    CallExpression(node) {
      const method = memberName(node.callee);
      if (!method) return;
      const arg = node.arguments[0];
      if (UNSAFE_METHODS.has(method) && isDynamic(arg, ctx)) return ctx.report(sqlConcat, node);
      if (!METHODS.has(method) || !isBuiltString(arg, ctx)) return;
      if (stringParts(arg).some((p) => SQL.test(p))) ctx.report(sqlConcat, node);
    },
  }),
};
