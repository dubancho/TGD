import {
  isBuiltString,
  isDynamic,
  isStaticString,
  memberName,
  type Rule,
  type ScanContext,
  stringParts,
  unwrap,
} from './ast.js';

const METHODS = new Set(['query', 'execute', 'raw']);
/** Prisma: aceptan cualquier texto, así que todo lo dinámico es inseguro. */
const UNSAFE_METHODS = new Set(['$queryRawUnsafe', '$executeRawUnsafe']);
const SQL =
  /\b(?:select|insert|update|delete|from|where|into|values|set|drop|create|alter|union|order\s+by|group\s+by|join)\b/i;

/** `static`: texto SQL fijo. `built`: SQL armado con valores. */
type Sql = 'static' | 'built' | undefined;
type Expr = Parameters<typeof unwrap>[0];

function classify(node: Expr, vars: Map<string, Sql>, ctx: ScanContext): Sql {
  const n = unwrap(node);
  if (!n) return undefined;
  if (n.type === 'Identifier') return vars.get(n.name);
  const isSql = stringParts(n).some((p) => SQL.test(p));
  if (isSql && isBuiltString(n, ctx)) return 'built';
  if (n.type === 'BinaryExpression' && n.operator === '+') {
    const left = classify(n.left as Expr, vars, ctx);
    const right = classify(n.right, vars, ctx);
    if (left === 'built' || right === 'built') return 'built';
    if (left === 'static')
      return right === 'static' || !isDynamic(n.right, ctx) ? 'static' : 'built';
    if (right === 'static') return isDynamic(n.left as Expr, ctx) ? 'built' : 'static';
  }
  return isSql && isStaticString(n, ctx) ? 'static' : undefined;
}

export const sqlConcat: Rule = {
  id: 'js/sql-concat',
  severity: 'high',
  cwe: 'CWE-89',
  message: 'La consulta SQL se arma concatenando valores: permite inyección SQL.',
  fix: "Usa parámetros: db.query('SELECT * FROM users WHERE id = $1', [id]) (? en MySQL), o el tag sql`` de tu librería.",
  visitor: (ctx) => {
    // Por nombre y en orden de lectura: basta para `const sql = …; db.query(sql)`.
    const vars = new Map<string, Sql>();
    const set = (name: string, kind: Sql) => (kind ? vars.set(name, kind) : vars.delete(name));
    const shadow = (fn: { params: readonly { type: string; name?: unknown }[] }) => {
      for (const p of fn.params) if (typeof p.name === 'string') vars.delete(p.name);
    };
    return {
      FunctionDeclaration: shadow,
      FunctionExpression: shadow,
      ArrowFunctionExpression: shadow,
      VariableDeclarator(node) {
        if (node.id.type === 'Identifier') set(node.id.name, classify(node.init, vars, ctx));
      },
      AssignmentExpression(node) {
        if (node.left.type !== 'Identifier') return;
        const { name } = node.left;
        const right = classify(node.right, vars, ctx);
        if (node.operator === '=') return void set(name, right);
        if (node.operator !== '+=') return;
        const grows =
          vars.get(name) === 'static' && isDynamic(node.right, ctx) && right !== 'static';
        if (right === 'built' || grows) vars.set(name, 'built');
      },
      CallExpression(node) {
        const method = memberName(node.callee);
        if (!method) return;
        const arg = node.arguments[0];
        if (UNSAFE_METHODS.has(method) && isDynamic(arg, ctx)) return ctx.report(sqlConcat, node);
        if (METHODS.has(method) && classify(arg, vars, ctx) === 'built')
          ctx.report(sqlConcat, node);
      },
    };
  },
};
