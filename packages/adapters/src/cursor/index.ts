import type { Adapter, AdapterOutput, Decision, EventKind, HookEvent } from '@vigia/contracts';
import {
  asPayload,
  isObject,
  type Payload,
  projectPath,
  required,
  slashed,
  text,
  toArgs,
} from '../shared.js';

/** Nombre del hook cuando el payload no lo trae. */
const DEFAULT_HOOK: Record<EventKind, string> = {
  'pre-shell': 'beforeShellExecution',
  'pre-read': 'beforeReadFile',
  'pre-edit': 'preToolUse',
  'post-edit': 'afterFileEdit',
  stop: 'stop',
};

const hookName = (payload: Payload, kind: EventKind) =>
  text(payload, 'hook_event_name') ?? DEFAULT_HOOK[kind];

/** Raíz del workspace que contiene el archivo; sin archivo, la primera. */
function workspaceRoot(payload: Payload, file: string | undefined, cwd: string): string {
  const roots = Array.isArray(payload.workspace_roots)
    ? payload.workspace_roots.filter((r): r is string => typeof r === 'string').map(slashed)
    : [];
  const own = file && roots.find((r) => projectPath(file, r) !== slashed(file));
  return own || roots[0] || cwd;
}

/**
 * Adaptador de Cursor (F16). `beforeShellExecution`, `beforeReadFile` y `afterFileEdit` son
 * directos; las ediciones se bloquean antes con `preToolUse` y el motivo vuelve al agente con
 * `postToolUse`, porque `afterFileEdit` no admite respuesta.
 */
export const cursorAdapter: Adapter = {
  ide: 'cursor',

  parse(kind, raw, cwd) {
    const payload = asPayload(raw);
    const hook = hookName(payload, kind);
    const args = toArgs(payload.tool_input);
    const file =
      text(payload, 'file_path') ?? text(args, 'file_path', 'path', 'target_file') ?? undefined;
    const root = workspaceRoot(payload, file, cwd);
    const sessionId = text(payload, 'conversation_id');
    const base = { ide: 'cursor', cwd: root, ...(sessionId ? { sessionId } : {}), raw } as const;
    const filePath = () => projectPath(required(file, 'file_path'), root);

    if (hook === 'beforeShellExecution')
      return { ...base, kind: 'pre-shell', command: required(text(payload, 'command'), 'command') };
    if (hook === 'beforeReadFile') return { ...base, kind: 'pre-read', filePath: filePath() };
    // Después de editar no se manda contenido: el motor lee el archivo completo ya guardado.
    if (hook === 'afterFileEdit') return { ...base, kind: 'post-edit', filePath: filePath() };
    if ((hook === 'preToolUse' || hook === 'postToolUse') && payload.tool_name === 'Write') {
      if (hook === 'postToolUse') return { ...base, kind: 'post-edit', filePath: filePath() };
      const content = text(args, 'content', 'contents', 'new_string', 'code_edit');
      return {
        ...base,
        kind: 'pre-edit',
        filePath: filePath(),
        ...(content === undefined ? {} : { content }),
      };
    }
    // Herramienta que Vigía no revisa aquí (p. ej. Shell, que ya pasa por beforeShellExecution).
    return { ...base, kind };
  },

  render: (decision, event) => respond(decision, event),
};

/**
 * Cursor bloquea si un hook de permiso no responde JSON válido, así que al permitir también se
 * responde. Nunca `ask`: en `preToolUse` Cursor lo acepta pero no lo aplica.
 */
function respond(decision: Decision, event: HookEvent): AdapterOutput {
  const hook = hookName(isObject(event.raw) ? event.raw : {}, event.kind);
  const message = decision.agentMessage;
  const json = (body: Payload, stderr = ''): AdapterOutput => ({
    stdout: JSON.stringify(body),
    stderr,
    exitCode: 0,
  });

  if (hook === 'afterFileEdit') return json({}, message ? `${message}\n` : '');
  if (hook === 'postToolUse') return json(message ? { additional_context: message } : {});

  const body: Payload = { permission: decision.action };
  if (message) {
    body.user_message = message;
    // `beforeReadFile` solo admite `permission` y `user_message`.
    if (hook !== 'beforeReadFile') body.agent_message = message;
  }
  return json(body);
}
