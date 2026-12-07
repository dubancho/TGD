// Registra el payload de un hook y, para `lodahs`, prueba una forma de bloquear.
import { mkdirSync, writeFileSync } from 'node:fs';
const [event = 'evento', mode = 'log'] = process.argv.slice(2);
let text = '';
for await (const chunk of process.stdin) text += chunk;
mkdirSync('out', { recursive: true });
writeFileSync(`out/${event}-${Date.now()}.json`, text);
let p = {};
try { p = JSON.parse(text); } catch {}
const args = p.tool_input ?? p.toolArgs;
const command = (typeof args === 'string' ? args : args?.command) ?? p.command ?? '';
const reason = 'El paquete "lodahs" no es el que buscas. Usa: npm install lodash';
if (command.includes('lodahs') && mode === 'json') {
  // Copilot lee los campos de arriba, Claude Code `hookSpecificOutput` y Cursor `permission`.
  const deny = { permissionDecision: 'deny', permissionDecisionReason: reason };
  const out = p.cursor_version
    ? { permission: 'deny', agent_message: reason, user_message: reason }
    : { ...deny, hookSpecificOutput: { hookEventName: 'PreToolUse', ...deny } };
  process.stdout.write(JSON.stringify(out));
} else if (command.includes('lodahs') && mode === 'exit2') {
  process.stderr.write(reason);
  process.exit(2);
} else if (p.cursor_version) {
  process.stdout.write(JSON.stringify({ permission: 'allow' }));
}
