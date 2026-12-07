import {
  fromNetwork,
  isBuiltString,
  isDynamic,
  isStringLiteral,
  memberName,
  type Rule,
  resolveCallee,
  unwrap,
} from './ast.js';

const TIMERS = new Set(['setTimeout', 'setInterval', 'setImmediate']);
const VM = new Set(['runInNewContext', 'runInThisContext', 'runInContext', 'compileFunction']);

export const evalRule: Rule = {
  id: 'js/eval',
  severity: 'high',
  cwe: 'CWE-95',
  message:
    'Ejecuta texto como código (eval, new Function, vm o un timer con string): permite inyección de código.',
  fix: 'Para datos usa JSON.parse(texto); para diferir trabajo pasa una función: setTimeout(() => tarea(), ms).',
  visitor: (ctx) => {
    const check = (
      callee: string | undefined,
      args: { length: number; 0?: unknown },
      node: { start: number },
      first: Parameters<typeof isDynamic>[0],
    ) => {
      if (!callee || fromNetwork(first, ctx)) return; // eso lo reporta js/remote-code
      if (callee === 'eval' && args.length > 0) return ctx.report(evalRule, node);
      if (callee === 'Function' && isDynamic(first, ctx)) return ctx.report(evalRule, node);
      if (TIMERS.has(callee) && (isStringLiteral(unwrap(first)) || isBuiltString(first, ctx)))
        return ctx.report(evalRule, node);
    };
    const nameOf = (callee: Parameters<typeof unwrap>[0]) => {
      const c = unwrap(callee);
      if (c?.type === 'Identifier') return c.name;
      const m = memberName(c);
      // `window.eval`, `globalThis.setTimeout`, `vm.runInNewContext`.
      return m;
    };
    return {
      CallExpression(node) {
        check(nameOf(node.callee), node.arguments, node, node.arguments[0]);
        // Solo las funciones del módulo vm reciben código; `script.runInContext(ctx)` recibe el contexto.
        const target = resolveCallee(node, ctx);
        const first = node.arguments[0];
        if (
          target?.module === 'vm' &&
          VM.has(target.name) &&
          isDynamic(first, ctx) &&
          !fromNetwork(first, ctx)
        )
          ctx.report(evalRule, node);
      },
      NewExpression(node) {
        const name = nameOf(node.callee);
        if (name === 'Function') check(name, node.arguments, node, node.arguments.at(-1));
        // `new vm.Script(code)`
        const target = resolveCallee(node, ctx);
        if (
          target?.module === 'vm' &&
          target.name === 'Script' &&
          isDynamic(node.arguments[0], ctx) &&
          !fromNetwork(node.arguments[0], ctx)
        )
          ctx.report(evalRule, node);
      },
    };
  },
};
