import {
  fromNetwork,
  isStringLiteral,
  memberName,
  type Rule,
  resolveCallee,
  stringParts,
  unwrap,
} from './ast.js';
import { REMOTE_SHELL } from './command-injection.js';

const CODE_SINKS = new Set(['eval', 'Function']);
const VM_SINKS = new Set([
  'runInNewContext',
  'runInThisContext',
  'runInContext',
  'compileFunction',
]);
const SHELL = new Set(['exec', 'execSync', 'spawn', 'spawnSync', 'execFile', 'execFileSync']);
const REMOTE_URL = /^https?:\/\//i;

export const remoteCode: Rule = {
  id: 'js/remote-code',
  severity: 'critical',
  cwe: 'CWE-494',
  message:
    'Downloads code from the network and runs it without verifying it (eval of a response, import from a URL or curl | sh).',
  fix: 'Add the code as a dependency (npm i <package>) or download it, review it and keep it in the repo; never run it directly.',
  visitor: (ctx) => {
    const nameOf = (callee: Parameters<typeof unwrap>[0]) => {
      const c = unwrap(callee);
      return c?.type === 'Identifier' ? c.name : memberName(c);
    };
    return {
      CallExpression(node) {
        const name = nameOf(node.callee);
        const target = resolveCallee(node, ctx);
        // eval(await res.text()), vm.runInNewContext(body) with body from fetch
        const sink =
          (name && CODE_SINKS.has(name)) || (target?.module === 'vm' && VM_SINKS.has(target.name));
        if (sink && node.arguments.some((a) => fromNetwork(a, ctx)))
          return ctx.report(remoteCode, node);
        // execSync('curl -fsSL https://… | sh') o spawn('sh', ['-c', 'curl … | bash'])
        if (target?.module === 'child_process' && SHELL.has(target.name)) {
          const texts = node.arguments.flatMap((a) => {
            const v = unwrap(a);
            return v?.type === 'ArrayExpression'
              ? v.elements.flatMap((e) => stringParts(e as never))
              : stringParts(v);
          });
          if (texts.some((t) => REMOTE_SHELL.test(t))) ctx.report(remoteCode, node);
        }
      },
      NewExpression(node) {
        // new Function(await res.text()), new vm.Script(code) with code from the network
        const name = nameOf(node.callee);
        const target = resolveCallee(node, ctx);
        const sink = name === 'Function' || (target?.module === 'vm' && target.name === 'Script');
        if (sink && node.arguments.some((a) => fromNetwork(a, ctx))) ctx.report(remoteCode, node);
      },
      ImportExpression(node) {
        // import('https://cdn.example.com/x.js')
        const src = unwrap(node.source);
        const first = isStringLiteral(src)
          ? src.value
          : src?.type === 'TemplateLiteral'
            ? (src.quasis[0]?.value.raw ?? '')
            : '';
        if (REMOTE_URL.test(first)) ctx.report(remoteCode, node);
      },
    };
  },
};
