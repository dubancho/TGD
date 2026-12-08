import { type Rule, resolveCallee } from './ast.js';

/** Libraries that rebuild functions when deserializing (code execution from a payload). */
const UNSAFE: Record<string, ReadonlySet<string>> = {
  'node-serialize': new Set(['unserialize']),
  'serialize-to-js': new Set(['deserialize']),
  funcster: new Set(['deepDeserialize', 'deserialize']),
};

export const unsafeDeserialization: Rule = {
  id: 'js/unsafe-deserialization',
  severity: 'critical',
  cwe: 'CWE-502',
  message: 'Deserializes with a library that can run code from the payload (e.g. node-serialize).',
  fix: 'Use JSON.parse(text) and validate the shape with a schema (e.g. zod: Schema.parse(JSON.parse(text))).',
  visitor: (ctx) => ({
    CallExpression(node) {
      const target = resolveCallee(node, ctx);
      if (target && UNSAFE[target.module]?.has(target.name))
        ctx.report(unsafeDeserialization, node);
    },
  }),
};
