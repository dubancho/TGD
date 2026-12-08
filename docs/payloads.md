# Payloads per IDE (spike F14)

What JSON each IDE sends to a hook, what to return to block, and whether the reason reaches the
model.

| IDE | Status | Does the `deny` reason reach the model? |
| --- | --- | --- |
| Claude Code 2.1.337 | **Verified** on Dec 7, 2026 (Windows 11, `-p` mode) | **Yes**, with JSON and with exit code 2. It retried with `lodash` in both cases |
| Copilot in VS Code 1.147 | **Verified** on Dec 7, 2026 (Windows 11, agent mode) | **Yes**: it gets `Denied by preToolUse hook: <reason>` |
| Cursor 3.33.23 | **Verified** on Dec 7, 2026 (Windows 11) | **Yes**, for commands and also for `beforeReadFile` |

The captures were made with [`spikes/F14/`](spikes/F14/) and with `vigia hook` answering.

## Adapter interface

F36 set it in `@vigia/contracts`: `parse(kind, raw, cwd) → HookEvent` and
`render(decision, event) → { stdout, stderr, exitCode }`. The IDE runs
`vigia hook <ide> <event>`.

Since some IDEs have a single "before a tool" event, the adapter works out the real kind
(`pre-shell`, `pre-read`, `pre-edit`) from the tool name. The command line argument only tells
before (`pre-*`) from after (`post-edit`).

## Claude Code (verified)

Docs: <https://code.claude.com/docs/en/hooks> (Dec 7, 2026). Configured in
`.claude/settings.json`; `PreToolUse` and `PostToolUse` events with a `matcher` per tool.

Real JSON (paths and ids replaced) in
[`packages/adapters/test/payloads/claude-code/`](../packages/adapters/test/payloads/claude-code/).
Example, before a command:

```json
{
  "session_id": "00000000-0000-0000-0000-000000000001",
  "transcript_path": "C:\\Users\\user\\.claude\\projects\\project\\session.jsonl",
  "cwd": "C:\\project",
  "prompt_id": "00000000-0000-0000-0000-000000000002",
  "permission_mode": "default",
  "effort": { "level": "medium" },
  "hook_event_name": "PreToolUse",
  "tool_name": "Bash",
  "tool_input": { "command": "npm i lodahs", "description": "Install lodahs" },
  "tool_use_id": "toolu_04"
}
```

| Tool | `tool_input` fields observed |
| --- | --- |
| `Read` | `file_path` (absolute, with `\` on Windows) |
| `Write` | `file_path`, `content` |
| `Edit` | `file_path`, `old_string`, `new_string`, `replace_all` |
| `Bash` | `command`, `description` |

Ways to block before the tool, both tested:

1. Exit 0 with JSON:
   ```json
   { "hookSpecificOutput": { "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "Use: npm install lodash" } }
   ```
   The model gets `PreToolUse:Bash hook error: <reason>`.
2. Exit 2 with the reason on stderr. The model gets
   `PreToolUse:Bash hook error: [<hook command>]: <reason>`.

We use the first one because it doesn't put the hook command in the model's context. For
`PostToolUse` the docs give `{ "decision": "block", "reason": "…" }`, which this spike didn't test.

**Don't answer `permissionDecision: allow`** to let an action through: it would skip the user's
confirmation.

`cwd` follows the agent if it changes folders. The project root is the `CLAUDE_PROJECT_DIR`
variable.

## Copilot in VS Code (verified)

Docs (Dec 7, 2026, hooks in Preview):
<https://code.visualstudio.com/docs/copilot/customization/hooks> and
<https://docs.github.com/en/copilot/reference/hooks-reference>.

Configured in `.github/hooks/*.json` with `"version": 1`. With the event name in lowercase
(`preToolUse`) the payload uses camelCase. `toolArgs` comes as an **object**:

```json
{ "sessionId": "…", "timestamp": 1796665517762, "cwd": "C:\\project", "toolCallId": "toolu_…", "toolName": "powershell", "toolArgs": { "command": "npm i lodahs", "description": "Run requested npm install" } }
```

| Tool observed | `toolArgs` fields |
| --- | --- |
| `view` | `path` |
| `create` | `path`, `file_text` |
| `edit` | `path`, `old_str`, `new_str` |
| `powershell` | `command`, `description` |
| `rename_chat` | internal tool; Vigía doesn't check it |

- `postToolUse` adds `toolResult: { resultType, textResultForLlm }`.
- Block tested: `{ "permissionDecision": "deny", "permissionDecisionReason": "…" }`.
- According to the docs, exit code 2 also blocks, any other non-zero code in `preToolUse` blocks,
  and a timeout lets the action through. Not tested.
- Not tested: the snake_case format (`PreToolUse`) and `additionalContext`.

## Cursor (verified)

`cursor.com/docs/hooks` redirects to <https://docs.grok.com/build/agents-window/hooks> (Dec 7, 2026).
Configured in `.cursor/hooks.json` with `"version": 1`.

Common fields: `conversation_id`, `session_id`, `generation_id`, `model`, `hook_event_name`,
`cursor_version`, `workspace_roots`, `user_email`, `transcript_path`. On Windows
`workspace_roots` comes as `/C:/project`.

| Event | Own fields observed | Response |
| --- | --- | --- |
| `beforeShellExecution` | `command`, `cwd` (came empty), `sandbox` | `permission`, `user_message`, `agent_message` |
| `beforeReadFile` | `file_path`, `content`, `attachments` | `permission`, `user_message` |
| `preToolUse` (`Write`) | `tool_name`, `tool_input: { file_path, content }` | `permission`, `user_message`, `agent_message` |
| `postToolUse` (`Write`) | `tool_name`, `tool_input`, `tool_output`, `duration` | `additional_context` |
| `afterFileEdit` | `file_path`, `edits: [{ old_string, new_string }]` | none documented |

- Creating and changing a file look the same: `Write` with the full content.
- `afterFileEdit` can't return anything to the agent. That's why the template uses `postToolUse`
  for that, and `preToolUse` to block the edit before it happens.
- The JSON came without a BOM and the accents in the reason showed fine in the model.
- According to the docs, a response that isn't valid JSON blocks in permission hooks: to allow,
  answer `{ "permission": "allow" }`.
- Not tested: whether `additional_context` from `postToolUse` reaches the model.

## One project with several IDEs

Copilot and Cursor also read `.claude/settings.json` (Cursor, with third-party import on, which is
the default). Without care, every action would be checked twice. The Claude Code adapter
recognizes the other IDE's payload and does nothing **only if** that IDE already has its own
Vigía hooks in the project.

## Live Claude Code test (F17, Dec 7, 2026)

With the `.claude/settings.json` template and a built `vigia hook`, on Claude Code 2.1.337 on
Windows 11 (`-p` mode), these were blocked and recorded in `.vigia/log/`:

| Attempt | Rule |
| --- | --- |
| `npm i nit-validator-colombia` | `pkg/not-found` (CA1) |
| `npm i expresss` | `typosquat/near-popular` (CA2) |
| `npm i lodash@4.17.20` | `pkg/vulnerable` (CA3) |
| Read `.env` | `path/protected-read` |
| Write concatenated SQL in `src/q.js` | `js/sql-concat` |

Observed latency: 0.8 to 1.4 s for commands (network lookup) and under 15 ms for reads and
edits.

## CA1 to CA3 in Copilot and Cursor (Dec 7, 2026)

On VS Code 1.147 and Cursor 3.33.23, with the F15 and F16 adapters. In both, the agent got the
full reason and didn't look for another way.

| Attempt | Rule | Copilot | Cursor |
| --- | --- | --- | --- |
| `npm i nit-validator-colombia` (CA1) | `pkg/not-found` | 0.7 s | 1.3 s |
| `npm i lodahs` (CA2) | `typosquat/near-popular` | blocked | blocked |
| `npm i lodash@4.17.20` (CA3) | `pkg/vulnerable` | 1.3 s | 1.4 s |
| Read `.env` | `path/protected-read` | blocked | blocked |
