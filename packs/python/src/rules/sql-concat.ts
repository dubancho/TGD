import type { Finding } from '@vigia/contracts';
import type { Node } from 'web-tree-sitter';

const METHODS = new Set(['execute', 'executemany', 'executescript', 'raw']);
const SQL =
  /\b(?:select|insert|update|delete|from|where|into|values|set|drop|create|alter|union|order\s+by|group\s+by|join)\b/i;

export const RULE = {
  ruleId: 'py/sql-concat',
  severity: 'high',
  cwe: 'CWE-89',
  message: 'La consulta SQL se arma con f-string, % , + o .format: permite inyección SQL.',
  fix: "Usa parámetros: cursor.execute('SELECT * FROM users WHERE id = %s', (user_id,)) (? en sqlite3).",
} as const satisfies Omit<Finding, 'location'>;

/** Texto literal sin interpolación: `"…"`, `'…'`, `"""…"""`, o una f-string sin `{}`. */
function isPlainString(node: Node | null): boolean {
  if (!node) return false;
  if (node.type === 'string') return !node.namedChildren.some((c) => c?.type === 'interpolation');
  // Literales pegados: "a" "b"
  if (node.type === 'concatenated_string') return node.namedChildren.every((c) => isPlainString(c));
  return false;
}

/** Partes de texto literal de la expresión, para saber si es SQL. */
function stringText(node: Node | null): string {
  if (!node) return '';
  if (node.type === 'string' || node.type === 'concatenated_string') return node.text;
  return node.namedChildren.map((c) => stringText(c)).join(' ');
}

/** f-string con `{}`, `"…" % x`, `"…" + x` o `"…".format(…)`. */
function isBuiltString(node: Node | null): boolean {
  if (!node) return false;
  if (node.type === 'parenthesized_expression') return isBuiltString(node.namedChildren[0] ?? null);
  if (node.type === 'string') return node.namedChildren.some((c) => c?.type === 'interpolation');
  if (node.type === 'concatenated_string') return node.namedChildren.some((c) => isBuiltString(c));
  if (node.type === 'binary_operator') {
    const op = node.childForFieldName('operator')?.type;
    const left = node.childForFieldName('left');
    const right = node.childForFieldName('right');
    if (op === '%') return isPlainString(left) || isBuiltString(left);
    if (op === '+') {
      const leftStr = isPlainString(left) || isBuiltString(left);
      const rightStr = isPlainString(right) || isBuiltString(right);
      return (leftStr || rightStr) && !(isPlainString(left) && isPlainString(right));
    }
    return false;
  }
  if (node.type === 'call') {
    const fn = node.childForFieldName('function');
    return (
      fn?.type === 'attribute' &&
      fn.childForFieldName('attribute')?.text === 'format' &&
      isPlainString(fn.childForFieldName('object'))
    );
  }
  return false;
}

/** `static`: texto SQL fijo. `built`: SQL armado con valores. */
type Sql = 'static' | 'built' | undefined;

function classify(node: Node | null, vars: Map<string, Sql>): Sql {
  if (!node) return undefined;
  if (node.type === 'parenthesized_expression')
    return classify(node.namedChildren[0] ?? null, vars);
  if (node.type === 'identifier') return vars.get(node.text);
  const isSql = SQL.test(stringText(node));
  if (isSql && isBuiltString(node)) return 'built';
  if (node.type === 'binary_operator') {
    const left = node.childForFieldName('left');
    const right = node.childForFieldName('right');
    const kinds = [classify(left, vars), classify(right, vars)];
    if (kinds.includes('built')) return 'built';
    if (kinds[0] === 'static') return isPlainString(right) || kinds[1] ? 'static' : 'built';
    if (kinds[1] === 'static') return isPlainString(left) ? 'static' : 'built';
  }
  if (node.type === 'call') {
    const fn = node.childForFieldName('function');
    const object = fn?.type === 'attribute' ? fn.childForFieldName('object') : null;
    if (fn?.childForFieldName('attribute')?.text === 'format' && classify(object, vars))
      return 'built';
  }
  return isSql && isPlainString(node) ? 'static' : undefined;
}

function set(vars: Map<string, Sql>, name: string, kind: Sql): void {
  if (kind) vars.set(name, kind);
  else vars.delete(name);
}

/** Sigue las variables en orden de lectura; cada función parte de una copia de las de fuera. */
function visit(node: Node, vars: Map<string, Sql>, lines: number[]): void {
  const scope = node.type === 'function_definition' ? new Map(vars) : vars;
  if (node.type === 'function_definition')
    for (const p of node.childForFieldName('parameters')?.namedChildren ?? [])
      if (p) scope.delete(p.text);

  if (node.type === 'call') check(node, scope, lines);
  for (const child of node.namedChildren) if (child) visit(child, scope, lines);

  const left = node.childForFieldName('left');
  if (left?.type !== 'identifier') return;
  const right = node.childForFieldName('right');
  if (node.type === 'assignment') set(scope, left.text, classify(right, scope));
  if (node.type === 'augmented_assignment') {
    const kind = classify(right, scope);
    const grows = scope.get(left.text) === 'static' && !isPlainString(right) && !kind;
    if (kind === 'built' || grows) scope.set(left.text, 'built');
  }
}

function check(call: Node, vars: Map<string, Sql>, lines: number[]): void {
  const fn = call.childForFieldName('function');
  const method = fn?.type === 'attribute' ? fn.childForFieldName('attribute')?.text : undefined;
  if (!method || !METHODS.has(method)) return;
  // Primer argumento real: un comentario dentro de los paréntesis también es un hijo con nombre.
  const first =
    call.childForFieldName('arguments')?.namedChildren.find((c) => c?.type !== 'comment') ?? null;
  if (first?.type === 'keyword_argument') return;
  if (classify(first, vars) === 'built') lines.push(call.startPosition.row + 1);
}

/** `cursor.execute(<sql armado>)` y equivalentes. Devuelve la línea (1-based) de cada llamada. */
export function findSqlConcat(root: Node): number[] {
  const lines: number[] = [];
  visit(root, new Map(), lines);
  return [...new Set(lines)];
}
