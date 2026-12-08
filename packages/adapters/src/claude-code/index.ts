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
/** Search inside files or list them: with `path` or `glob` they can point at a secret. */
const SEARCH = new Set(['Grep', 'Glob']);
/** MCP tools that write, by name (`mcp__filesystem__write_file`). */
const MCP_WRITE = /(?:write|edit|create|move|rename|delete|remove|patch)/i;

/**
 * Copilot and Cursor also read `.claude/settings.json`. If that IDE already has its Vigía hooks,
 * this one doesn't repeat the check; if it doesn't, it checks, so the IDE isn't left unprotected.
 * Cursor sends `cursor_version`; Copilot, `timestamp`. Claude Code sends neither.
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

/** New text the edit brings: the whole file on `Write`, fragments on the others. */
function newContent(args: Payload): string | undefined {
  if (Array.isArray(args.edits))
    return args.edits.map((e) => (isObject(e) ? (text(e, 'new_string') ?? '') : '')).join('\n');
  return text(args, 'content', 'new_string', 'new_source');
}

/**
 * Path a search or an MCP tool touches. `Grep` with `glob: ".env*"` on the root is
 * checked as `.env*`, which the paths check recognizes as a wildcard that matches a secret.
 */
function searchTarget(tool: string, args: Payload): string | undefined {
  const path = text(args, 'path', 'file_path', 'filePath', 'source', 'destination');
  // In `Glob` the pattern is the path; in `Grep`, `pattern` is the regular expression and doesn't count.
  const glob = tool === 'Glob' ? text(args, 'pattern') : text(args, 'glob');
  if (!glob) return path;
  if (glob.includes('/') || !path) return glob;
  return `${path.replace(/\/+$/, '')}/${glob}`;
}

/** Claude Code adapter (F17): `PreToolUse` and `PostToolUse`. */
export const claudeCodeAdapter: Adapter = {
  ide: 'claude-code',

  parse(kind, raw, cwd) {
    const payload = asPayload(raw);
    const tool = required(text(payload, 'tool_name'), 'tool_name');
    const args = toArgs(payload.tool_input);
    // The payload's `cwd` follows the agent if it changes folders; the root is CLAUDE_PROJECT_DIR.
    const root = process.env.CLAUDE_PROJECT_DIR || text(payload, 'cwd') || cwd;
    const native = nativeHookOf(payload, root);
    if (native) throw new Error(`already checked by the ${native} hook`);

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
      // After an edit no content is sent: the engine reads the whole saved file.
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
 * When allowing, it doesn't answer `permissionDecision: allow`: that would skip the confirmation
 * Claude Code asks the user for.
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
