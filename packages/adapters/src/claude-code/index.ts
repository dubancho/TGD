import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

const SHELL = new Set(['Bash', 'PowerShell']);
const EDIT = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** Buscan dentro de archivos o los listan: con `path` o `glob` pueden apuntar a un secreto. */
const SEARCH = new Set(['Grep', 'Glob']);
/** Herramientas MCP que escriben, por su nombre (`mcp__filesystem__write_file`). */
const MCP_WRITE = /(?:write|edit|create|move|rename|delete|remove|patch)/i;

/**
 * Copilot y Cursor también leen `.claude/settings.json`. Si ese IDE ya tiene sus hooks de Vigía,
 * este no repite la revisión; si no los tiene, sí revisa, para no dejarlo sin protección.
 * Cursor manda `cursor_version`; Copilot, `timestamp`. Claude Code no manda ninguno de los dos.
 */
function nativeHookOf(payload: Payload, root: string): string | undefined {
  const [ide, file] =
    'cursor_version' in payload
      ? ['cursor', '.cursor/hooks.json']
      : 'timestamp' in payload
        ? ['copilot', '.github/hooks/vigia.json']
        : [];
  if (!ide || !file) return undefined;
  try {
    return readFileSync(join(root, file), 'utf8').includes(`hook ${ide}`) ? ide : undefined;
  } catch {
    return undefined;
  }
}

/** Texto nuevo que trae la edición: el archivo completo en `Write`, fragmentos en las demás. */
function newContent(args: Payload): string | undefined {
  if (Array.isArray(args.edits))
    return args.edits.map((e) => (isObject(e) ? (text(e, 'new_string') ?? '') : '')).join('\n');
  return text(args, 'content', 'new_string', 'new_source');
}

/**
 * Ruta que toca una búsqueda o una herramienta MCP. `Grep` con `glob: ".env*"` sobre la raíz se
 * revisa como `.env*`, que el check de rutas reconoce como comodín que trae un secreto.
 */
function searchTarget(tool: string, args: Payload): string | undefined {
  const path = text(args, 'path', 'file_path', 'filePath', 'source', 'destination');
  // En `Glob` el patrón es la ruta; en `Grep`, `pattern` es la expresión regular y no cuenta.
  const glob = tool === 'Glob' ? text(args, 'pattern') : text(args, 'glob');
  if (!glob) return path;
  if (glob.includes('/') || !path) return glob;
  return `${path.replace(/\/+$/, '')}/${glob}`;
}

/** Adaptador de Claude Code (F17): `PreToolUse` y `PostToolUse`. */
export const claudeCodeAdapter: Adapter = {
  ide: 'claude-code',

  parse(kind, raw, cwd) {
    const payload = asPayload(raw);
    const tool = required(text(payload, 'tool_name'), 'tool_name');
    const args = toArgs(payload.tool_input);
    // `cwd` del payload sigue al agente si cambia de carpeta; la raíz es CLAUDE_PROJECT_DIR.
    const root = process.env.CLAUDE_PROJECT_DIR || text(payload, 'cwd') || cwd;
    const native = nativeHookOf(payload, root);
    if (native) throw new Error(`ya lo revisa el hook de ${native}`);

    const sessionId = text(payload, 'session_id');
    const base = {
      ide: 'claude-code',
      cwd: root,
      ...(sessionId ? { sessionId } : {}),
      raw,
    } as const;
    const post = kind === 'post-edit';
    const filePath = () =>
      projectPath(required(text(args, 'file_path', 'notebook_path'), 'file_path'), root);

    if (!post && SHELL.has(tool))
      return { ...base, kind: 'pre-shell', command: required(text(args, 'command'), 'command') };
    if (!post && tool === 'Read') return { ...base, kind: 'pre-read', filePath: filePath() };
    if (!post && (SEARCH.has(tool) || tool.startsWith('mcp__'))) {
      const target = searchTarget(tool, args);
      if (target) {
        const kind = tool.startsWith('mcp__') && MCP_WRITE.test(tool) ? 'pre-edit' : 'pre-read';
        return { ...base, kind, filePath: projectPath(target, root) };
      }
    }
    if (EDIT.has(tool)) {
      // Después de editar no se manda contenido: el motor lee el archivo completo ya guardado.
      if (post) return { ...base, kind: 'post-edit', filePath: filePath() };
      const content = newContent(args);
      return {
        ...base,
        kind: 'pre-edit',
        filePath: filePath(),
        ...(content === undefined ? {} : { content }),
      };
    }
    return { ...base, kind };
  },

  render: (decision, event) => respond(decision, event),
};

/**
 * Al permitir no se responde `permissionDecision: allow`: eso saltaría la confirmación que Claude
 * Code le pide al usuario.
 */
function respond(decision: Decision, event: HookEvent): AdapterOutput {
  const message = decision.agentMessage;
  const deny = decision.action === 'deny';
  if (!deny && !message) return { stdout: '', stderr: '', exitCode: 0 };

  const post = event.kind === 'post-edit';
  const hookEventName = post ? 'PostToolUse' : 'PreToolUse';
  const body: Payload =
    deny && post
      ? { decision: 'block', reason: message }
      : {
          hookSpecificOutput: deny
            ? { hookEventName, permissionDecision: 'deny', permissionDecisionReason: message }
            : { hookEventName, additionalContext: message },
        };
  return { stdout: JSON.stringify(body), stderr: '', exitCode: 0 };
}
