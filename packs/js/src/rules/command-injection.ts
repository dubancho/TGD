import { isDynamic, type Rule, resolveCallee, stringParts } from './ast.js';

const EXEC = new Set(['exec', 'execSync']);
/** `curl … | sh` dentro del comando: lo reporta js/remote-code. */
export const REMOTE_SHELL = /\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/;

export const commandInjection: Rule = {
  id: 'js/command-injection',
  severity: 'critical',
  cwe: 'CWE-78',
  message:
    'child_process.exec recibe un comando armado con datos variables: permite inyección de comandos.',
  fix: "Usa execFile o spawn con los argumentos en un arreglo, sin shell: execFile('git', ['log', rama]).",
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
