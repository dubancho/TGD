import type { Adapter, AdapterOutput, Decision, HookEvent } from '@vigia/contracts';
import {
  asPayload,
  isObject,
  type Payload,
  projectPath,
  required,
  text,
  toArgs,
} from '../shared.js';

// En VS Code se observaron `powershell`, `view`, `create` y `edit` (ver docs/payloads.md). `bash`
// está documentado; los demás nombres no están verificados.
const SHELL = new Set(['bash', 'powershell', 'shell', 'run_in_terminal']);
const READ = new Set(['view', 'read', 'read_file']);
const EDIT = new Set([
  'create',
  'edit',
  'write',
  'str_replace_editor',
  'apply_patch',
  'create_file',
  'replace_string_in_file',
  'insert_edit_into_file',
]);

const PATH_KEYS = ['path', 'filePath', 'file_path'];
const CONTENT_KEYS = ['content', 'file_text', 'new_str', 'new_string', 'newString', 'code'];
const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm;

/**
 * Archivo y contenido de una edición. `apply_patch` puede tocar varios archivos y `HookEvent`
 * solo lleva uno: se prefiere uno oculto (`.vigia/`, `.github/`), que es el que más importa.
 */
function editTarget(args: Payload, rawArgs: unknown): { path?: string; content?: string } {
  const direct = text(args, ...PATH_KEYS);
  if (direct) {
    const content = text(args, ...CONTENT_KEYS);
    return content === undefined ? { path: direct } : { path: direct, content };
  }
  const patch = text(args, 'input', 'patch') ?? (typeof rawArgs === 'string' ? rawArgs : '');
  const files = [...patch.matchAll(PATCH_FILE)].map((m) => (m[1] ?? '').trim());
  const path = files.find((f) => f.startsWith('.')) ?? files[0];
  return path ? { path, content: patch } : {};
}

/**
 * Adaptador de GitHub Copilot (F15). Copilot tiene un solo `preToolUse`, así que el tipo de evento
 * sale del nombre de la herramienta; el argumento de `vigia hook` solo distingue antes de después.
 * Acepta el payload en camelCase (`preToolUse`) y en snake_case (`PreToolUse`).
 */
export const copilotAdapter: Adapter = {
  ide: 'copilot',

  parse(kind, raw, cwd) {
    const payload = asPayload(raw);
    const tool = required(text(payload, 'toolName', 'tool_name'), 'toolName').toLowerCase();
    const rawArgs = payload.toolArgs ?? payload.tool_input;
    const args = toArgs(rawArgs);
    const root = text(payload, 'cwd') || cwd;
    const sessionId = text(payload, 'sessionId', 'session_id');
    const base = { ide: 'copilot', cwd: root, ...(sessionId ? { sessionId } : {}), raw } as const;
    const post = kind === 'post-edit';

    // `str_replace_editor` también lee, con `command: "view"`.
    const reads = READ.has(tool) || (tool === 'str_replace_editor' && args.command === 'view');

    if (!post && SHELL.has(tool))
      return { ...base, kind: 'pre-shell', command: required(text(args, 'command'), 'command') };
    if (!post && reads) {
      const file = required(text(args, ...PATH_KEYS), 'path');
      return { ...base, kind: 'pre-read', filePath: projectPath(file, root) };
    }
    if (EDIT.has(tool) && !reads) {
      const { path, content } = editTarget(args, rawArgs);
      const filePath = projectPath(required(path, 'path'), root);
      // Después de editar no se manda contenido: el motor lee el archivo completo ya guardado.
      if (post) return { ...base, kind: 'post-edit', filePath };
      return { ...base, kind: 'pre-edit', filePath, ...(content === undefined ? {} : { content }) };
    }
    // Búsquedas y listados (`grep_search`, `file_search`, `list_dir`) con una ruta o un patrón de
    // archivos: se revisan como lectura, para que no muestren un `.env`.
    const target = text(args, 'includePattern', 'path', 'filePath', 'file_path', 'dirPath');
    if (!post && target) return { ...base, kind: 'pre-read', filePath: projectPath(target, root) };
    // Herramienta que Vigía no revisa: sin comando ni archivo, ningún check tiene qué mirar.
    return { ...base, kind };
  },

  render: (decision, event) => respond(decision, event),
};

function respond(decision: Decision, event: HookEvent): AdapterOutput {
  const message = decision.agentMessage;
  const deny = decision.action === 'deny';
  if (!deny && !message) return { stdout: '', stderr: '', exitCode: 0 };

  const post = event.kind === 'post-edit';
  const body: Payload = {};
  if (deny && !post) {
    body.permissionDecision = 'deny';
    body.permissionDecisionReason = message;
  } else {
    body.additionalContext = message;
    if (deny) Object.assign(body, { decision: 'block', reason: message });
  }
  // El payload snake_case es el formato compatible con VS Code, que espera `hookSpecificOutput`.
  if (isObject(event.raw) && 'tool_name' in event.raw) {
    const hookEventName = post ? 'PostToolUse' : 'PreToolUse';
    body.hookSpecificOutput =
      deny && !post
        ? { hookEventName, permissionDecision: 'deny', permissionDecisionReason: message }
        : { hookEventName, additionalContext: message };
  }
  return { stdout: JSON.stringify(body), stderr: '', exitCode: 0 };
}
