// Regla py/sql-concat con web-tree-sitter + tree-sitter-python (WASM).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Language, Parser } from 'web-tree-sitter';

const require = createRequire(import.meta.url);
await Parser.init();
const parser = new Parser();
parser.setLanguage(await Language.load(require.resolve('tree-sitter-python/tree-sitter-python.wasm')));

const METHODS = new Set(['execute', 'executemany', 'raw']);
const isStr = (n) => n.type === 'string' && !n.namedChildren.some((c) => c.type === 'interpolation');

function unsafe(arg) {
  if (!arg) return false;
  if (arg.type === 'string') return arg.namedChildren.some((c) => c.type === 'interpolation');
  if (arg.type === 'binary_operator') {
    const op = arg.childForFieldName('operator')?.type;
    const l = arg.childForFieldName('left');
    const r = arg.childForFieldName('right');
    if (op === '%') return isStr(l);
    if (op === '+') return (isStr(l) && !isStr(r)) || (!isStr(l) && isStr(r)) || unsafe(l) || unsafe(r);
  }
  if (arg.type === 'call') {
    const f = arg.childForFieldName('function');
    return f?.type === 'attribute' && f.childForFieldName('attribute')?.text === 'format' && isStr(f.childForFieldName('object'));
  }
  return false;
}

export function scan(code) {
  const tree = parser.parse(code);
  const hits = [];
  for (const call of tree.rootNode.descendantsOfType('call')) {
    const f = call.childForFieldName('function');
    if (f?.type !== 'attribute' || !METHODS.has(f.childForFieldName('attribute')?.text)) continue;
    const arg = call.childForFieldName('arguments')?.namedChildren[0];
    if (unsafe(arg)) hits.push(call.startPosition.row + 1);
  }
  tree.delete();
  return hits;
}

if (import.meta.main && process.argv[2]) console.log(JSON.stringify(scan(readFileSync(process.argv[2], 'utf8'))));
