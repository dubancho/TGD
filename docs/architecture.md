# Architecture

Vigía follows a ports and adapters architecture. The engine is the domain; every IDE, pack and external source is an adapter.

```text
contracts  ←  core  ←  cli
    ↑          ↑
  packs     adapters
```

| Module | Responsibility | Doesn't |
| --- | --- | --- |
| `contracts` | Shared types | Hold logic |
| `core` | Runs checks, decides, builds the message, caches, logs | Know about IDEs or languages |
| `adapters` | Translate each IDE's payload to a `HookEvent` and the `Decision` to its format | Decide |
| `packs` | Rules, detector and install parser per language | Import `core` |
| `cli` | Wire everything: `init`, `hook`, `check`, `report`, `override` | Hold rules |

## Flow of an event

1. The IDE runs `vigia hook <ide> <event>` and passes the JSON on stdin.
2. The adapter turns it into a `HookEvent`.
3. `core` filters the checks by `appliesTo`, runs them in parallel within a time budget and collects the `Finding`s.
4. Any `high` or `critical` finding produces `deny`. The rest is `allow`, with a warning in the log.
5. The adapter returns the decision in the IDE's format (JSON on stdout or exit code 2).

## Decisions

Architecture decisions live in [`adr/`](adr/).
