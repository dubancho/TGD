import { isDynamic, type Rule, resolveCallee, stringParts } from './ast.js';

const EXEC = new Set(['exec', 'execSync']);
/** `curl … | sh` inside the command: js/remote-code reports it. */
export const REMOTE_SHELL = /\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/;

export const commandInjection: Rule = {
  id: 'js/command-injection',
  severity: 'critical',
  cwe: 'CWE-78',
  message:
    'child_process.exec receives a command built from variable data: it allows command injection.',
  fix: "Use execFile or spawn with the arguments in an array, without a shell: execFile('git', ['log', branch]).",
  visitor: (ctx) => ({
    CallExpression(node) {
      const target = resolveCallee(node, ctx);
      if (target?.module !== 'child_process' || !EXEC.has(target.name)) return;
      const arg = node.arguments[0];
      if (stringParts(arg).some((p) => REMOTE_SHELL.test(p))) return;
      if (isDynamic(arg, ctx)) ctx.report(commandInjection, node);
    },
  }),
};
