# Payloads por IDE (spike F14)

Qué JSON manda cada IDE a un hook, qué hay que devolver para bloquear y si el motivo llega al
modelo.

| IDE | Estado | ¿El motivo del `deny` llega al modelo? |
| --- | --- | --- |
| Claude Code 2.1.337 | **Verificado** el 7 dic 2026 (Windows 11, modo `-p`) | **Sí**, con JSON y con código 2. Reintentó con `lodash` en ambos casos |
| Copilot (VS Code 1.147) | **Sin verificar**: según documentación | Pendiente de captura |
| Cursor | **Sin verificar**: según documentación | Pendiente de captura |

Para capturar lo que falta: [`spikes/F14/`](spikes/F14/).

## Interfaz del adaptador

La fijó F36 en `@vigia/contracts`: `parse(kind, raw, cwd) → HookEvent` y
`render(decision, event) → { stdout, stderr, exitCode }`. El IDE ejecuta
`vigia hook <ide> <evento>`.

Como algunos IDE tienen un solo evento "antes de una herramienta", el adaptador deduce el tipo
real (`pre-shell`, `pre-read`, `pre-edit`) del nombre de la herramienta. El argumento de la línea de
comandos solo distingue antes (`pre-*`) de después (`post-edit`).

## Claude Code (verificado)

Documentación: <https://code.claude.com/docs/en/hooks> (7 dic 2026). Configuración en
`.claude/settings.json`; eventos `PreToolUse` y `PostToolUse` con `matcher` por herramienta.

JSON real (rutas e ids reemplazados) en
[`packages/adapters/test/payloads/claude-code/`](../packages/adapters/test/payloads/claude-code/).
Ejemplo, antes de un comando:

```json
{
  "session_id": "00000000-0000-0000-0000-000000000001",
  "transcript_path": "C:\\Users\\usuario\\.claude\\projects\\proyecto\\sesion.jsonl",
  "cwd": "C:\\proyecto",
  "prompt_id": "00000000-0000-0000-0000-000000000002",
  "permission_mode": "default",
  "effort": { "level": "medium" },
  "hook_event_name": "PreToolUse",
  "tool_name": "Bash",
  "tool_input": { "command": "npm i lodahs", "description": "Install lodahs" },
  "tool_use_id": "toolu_04"
}
```

| Herramienta | Campos de `tool_input` observados |
| --- | --- |
| `Read` | `file_path` (absoluta, con `\` en Windows) |
| `Write` | `file_path`, `content` |
| `Edit` | `file_path`, `old_string`, `new_string`, `replace_all` |
| `Bash` | `command`, `description` |

Formas de bloquear antes de la herramienta, ambas probadas:

1. Salida 0 con JSON:
   ```json
   { "hookSpecificOutput": { "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "Usa: npm install lodash" } }
   ```
   El modelo recibe `PreToolUse:Bash hook error: <motivo>`.
2. Salida 2 con el motivo en stderr. El modelo recibe
   `PreToolUse:Bash hook error: [<comando del hook>]: <motivo>`.

Usamos la primera porque no mete el comando del hook en el contexto del modelo. En `PostToolUse` la
documentación indica `{ "decision": "block", "reason": "…" }`, que no se probó en este spike.

**No respondas `permissionDecision: allow`** para dejar pasar: saltaría la confirmación del usuario.

`cwd` sigue al agente si cambia de carpeta. La raíz del proyecto es la variable
`CLAUDE_PROJECT_DIR`.

## Copilot en VS Code (sin verificar)

Documentación (7 dic 2026, hooks en Preview):
<https://code.visualstudio.com/docs/copilot/customization/hooks> y
<https://docs.github.com/en/copilot/reference/hooks-reference>.

Configuración en `.github/hooks/*.json` con `"version": 1`. Con el evento en minúscula
(`preToolUse`) el payload usa camelCase; con `PreToolUse`, snake_case.

```json
{ "sessionId": "…", "timestamp": 1796662685427, "cwd": "…", "toolName": "bash", "toolArgs": "{\"command\":\"npm i lodahs\"}" }
```

- Nombres de herramienta documentados: `bash`, `powershell`, `view`, `create`, `edit`.
- **Los campos de `toolArgs` no están documentados.** El adaptador acepta varios alias.
- Bloqueo: `{ "permissionDecision": "deny", "permissionDecisionReason": "…" }`. El código 2 también
  bloquea. Cualquier otro código distinto de 0 en `preToolUse` bloquea; un timeout deja pasar.
- `postToolUse` admite `additionalContext`.

## Cursor (sin verificar)

`cursor.com/docs/hooks` redirige a <https://docs.grok.com/build/agents-window/hooks> (7 dic 2026).
Configuración en `.cursor/hooks.json` con `"version": 1`.

Campos comunes: `conversation_id`, `generation_id`, `model`, `hook_event_name`, `cursor_version`,
`workspace_roots`, `user_email`, `transcript_path`.

| Evento | Campos propios | Respuesta |
| --- | --- | --- |
| `beforeShellExecution` | `command`, `cwd`, `sandbox` | `permission`, `user_message`, `agent_message` |
| `beforeReadFile` | `file_path`, `content`, `attachments` | `permission`, `user_message` |
| `preToolUse` | `tool_name`, `tool_input`, `cwd` | `permission`, `user_message`, `agent_message` |
| `postToolUse` | `tool_name`, `tool_input`, `tool_output` | `additional_context` |
| `afterFileEdit` | `file_path`, `edits[]` | ninguna documentada |

- `afterFileEdit` no puede devolver nada al agente. Para eso la plantilla usa `postToolUse` con
  `matcher: "Write"`, y `preToolUse` para bloquear la edición antes de que ocurra.
- Los campos de `tool_input` para `Write` no están documentados.
- Una respuesta que no es JSON válido bloquea en los hooks de permiso: al permitir hay que
  responder `{ "permission": "allow" }`.
- En Windows el comando corre en PowerShell.

## Un mismo proyecto con varios IDE

Copilot y Cursor también leen `.claude/settings.json` (Cursor, con la importación de terceros
activada, que viene así). Sin cuidado, cada acción se revisaría dos veces. El adaptador de Claude
Code reconoce el payload ajeno y no hace nada **solo si** ese IDE ya tiene sus propios hooks de
Vigía en el proyecto.

## Prueba en vivo de Claude Code (F17, 7 dic 2026)

Con la plantilla `.claude/settings.json` y `vigia hook` compilado, en Claude Code 2.1.337 sobre
Windows 11 (modo `-p`), se bloquearon y quedaron en `.vigia/log/`:

| Intento | Regla |
| --- | --- |
| `npm i nit-validator-colombia` | `pkg/not-found` (CA1) |
| `npm i expresss` | `typosquat/near-popular` (CA2) |
| `npm i lodash@4.17.20` | `pkg/vulnerable` (CA3) |
| Leer `.env` | `path/protected-read` |
| Escribir SQL concatenado en `src/q.js` | `js/sql-concat` |

Latencia observada: 0,8 a 1,4 s en comandos (consulta de red) y menos de 15 ms en lectura y
edición.
