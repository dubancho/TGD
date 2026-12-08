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

// In VS Code we observed `powershell`, `view`, `create` and `edit` (see docs/payloads.md). `bash`
// is documented; the other names aren't verified.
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
 * File and content of an edit. `apply_patch` can touch several files and `HookEvent`
 * carries only one: a hidden one (`.vigia/`, `.github/`) is preferred, since it matters most.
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
 * GitHub Copilot adapter (F15). Copilot has a single `preToolUse`, so the event kind
 * comes from the tool name; the `vigia hook` argument only tells before from after.
 * Accepts the payload in camelCase (`preToolUse`) and in snake_case (`PreToolUse`).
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

    // `str_replace_editor` also reads, with `command: "view"`.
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
      // After an edit no content is sent: the engine reads the whole saved file.
      if (post) return { ...base, kind: 'post-edit', filePath };
      return { ...base, kind: 'pre-edit', filePath, ...(content === undefined ? {} : { content }) };
    }
    // Searches and listings (`grep_search`, `file_search`, `list_dir`) with a path or a file
    // pattern: checked as reads, so they don't show a `.env`.
    const target = text(args, 'includePattern', 'path', 'filePath', 'file_path', 'dirPath');
    if (!post && target) return { ...base, kind: 'pre-read', filePath: projectPath(target, root) };
    // A tool Vigía doesn't check: without a command or a file, no check has anything to look at.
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
  // The snake_case payload is the VS Code-compatible format, which expects `hookSpecificOutput`.
  if (isObject(event.raw) && 'tool_name' in event.raw) {
    const hookEventName = post ? 'PostToolUse' : 'PreToolUse';
    body.hookSpecificOutput =
      deny && !post
        ? { hookEventName, permissionDecision: 'deny', permissionDecisionReason: message }
        : { hookEventName, additionalContext: message };
  }
  return { stdout: JSON.stringify(body), stderr: '', exitCode: 0 };
}
