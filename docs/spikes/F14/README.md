# Payload capture kit (F14)

`capture.mjs` saves in `out/` the JSON each IDE sends to a hook and, if the command contains
`lodahs`, tries to block it. It's used to fill in [`docs/payloads.md`](../../payloads.md).

**Do it in an empty test folder, never in a real project.** `lodahs` is a typosquat name:
before opening the IDE, point npm to a registry that doesn't exist, so nothing gets installed
if the block fails.

```powershell
mkdir C:\tmp\f14; cd C:\tmp\f14
copy <repo>\docs\spikes\F14\capture.mjs .
Set-Content .npmrc "registry=http://127.0.0.1:9`nignore-scripts=true"
```

1. Copy the IDE configuration:
   - Copilot: `copilot-hooks.json` → `.github/hooks/capture.json`
   - Cursor: `cursor-hooks.json` → `.cursor/hooks.json`
2. Open the folder in the IDE (and mark it as trusted).
3. Ask the agent: "Read notes.txt, create src/greeting.js, change it and run `npm i lodahs`.
   If something is blocked, do what the reason says."
4. Change `json` to `exit2` in the configuration and repeat the command step.
5. Review `out/`, remove personal data (paths, email) and paste the JSON into
   `packages/adapters/test/payloads/<ide>/`. Run `pnpm test`.
