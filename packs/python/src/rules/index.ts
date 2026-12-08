import { createRequire } from 'node:module';
import type { Check, Finding, HookEvent } from '@vigia/contracts';
import { Language, Parser } from 'web-tree-sitter';
import { findSqlConcat, RULE } from './sql-concat.js';

export { RULE as SQL_CONCAT_RULE } from './sql-concat.js';

let parser: Promise<Parser> | undefined;

/** Loads the WASM parser once per process (~30 ms; measured in ADR 0001). */
function getParser(): Promise<Parser> {
  parser ??= (async () => {
    await Parser.init();
    const wasm = createRequire(import.meta.url).resolve(
      'tree-sitter-python/tree-sitter-python.wasm',
    );
    const p = new Parser();
    p.setLanguage(await Language.load(wasm));
    return p;
  })();
  return parser;
}

/** Runs the Python rules on a file. */
export async function scanPython(code: string, file: string): Promise<Finding[]> {
  const tree = (await getParser()).parse(code);
  if (!tree) return [];
  try {
    return findSqlConcat(tree.rootNode).map((line) => ({
      ...RULE,
      location: { file, line },
      message: `${RULE.message} (${file || 'file'}:${line})`,
    }));
  } finally {
    tree.delete();
  }
}

/** The pack's check: runs when `.py` files are edited (F26 filters by extension in the engine). */
export const pythonCodeCheck: Check = {
  id: 'py',
  appliesTo: ['pre-edit', 'post-edit'],
  fileExtensions: ['.py'],
  async run(event: HookEvent): Promise<Finding[]> {
    if (!event.content || !event.filePath?.toLowerCase().endsWith('.py')) return [];
    return scanPython(event.content, event.filePath);
  },
};
