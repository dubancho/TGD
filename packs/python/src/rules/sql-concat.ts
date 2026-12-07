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

/** `cursor.execute(<sql armado>)` y equivalentes. Devuelve la línea (1-based) de cada llamada. */
export function findSqlConcat(root: Node): number[] {
  const lines: number[] = [];
  for (const call of root.descendantsOfType('call')) {
    if (!call) continue;
    const fn = call.childForFieldName('function');
    const method = fn?.type === 'attribute' ? fn.childForFieldName('attribute')?.text : undefined;
    if (!method || !METHODS.has(method)) continue;
    // Primer argumento real: un comentario dentro de los paréntesis también es un hijo con nombre.
    const first =
      call.childForFieldName('arguments')?.namedChildren.find((c) => c?.type !== 'comment') ?? null;
    if (first?.type === 'keyword_argument') continue;
    if (isBuiltString(first) && SQL.test(stringText(first))) lines.push(call.startPosition.row + 1);
  }
  return [...new Set(lines)];
}
