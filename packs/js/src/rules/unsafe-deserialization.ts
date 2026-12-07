import { type Rule, resolveCallee } from './ast.js';

/** Librerías que reconstruyen funciones al deserializar (ejecución de código con un payload). */
const UNSAFE: Record<string, ReadonlySet<string>> = {
  'node-serialize': new Set(['unserialize']),
  'serialize-to-js': new Set(['deserialize']),
  funcster: new Set(['deepDeserialize', 'deserialize']),
};

export const unsafeDeserialization: Rule = {
  id: 'js/unsafe-deserialization',
  severity: 'critical',
  cwe: 'CWE-502',
  message:
    'Deserializa con una librería que puede ejecutar código del payload (p. ej. node-serialize).',
  fix: 'Usa JSON.parse(texto) y valida la forma con un esquema (p. ej. zod: Esquema.parse(JSON.parse(texto))).',
  visitor: (ctx) => ({
    CallExpression(node) {
      const target = resolveCallee(node, ctx);
      if (target && UNSAFE[target.module]?.has(target.name))
        ctx.report(unsafeDeserialization, node);
    },
  }),
};
