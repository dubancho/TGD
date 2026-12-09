# Security policy

Vigía is a security tool, so we take any way of getting around it seriously.

## Reporting a vulnerability

Please don't open a public issue. Use GitHub's private reporting (**Security → Report a vulnerability**) and include:

- The Vigía version and the affected IDE.
- Steps to reproduce. For a bypass, the exact prompt or command.
- The impact you estimate.

We reply within 5 business days.

## How we protect this repository

- **Dependencies:** Dependabot opens weekly update PRs for npm and GitHub Actions, and waits 3 days after a release (7 for a major) before proposing it. `pnpm install --frozen-lockfile` keeps CI on the reviewed lockfile.
- **Code scanning:** CodeQL (`security-extended`) runs on every PR, on `main` and weekly, for TypeScript and the workflows.
- **OpenSSF Scorecard:** runs weekly and on `main`; the badge in the README links to the latest result.
- **CI:** read-only token by default, every Action pinned to a full commit SHA, and checkout without persisted credentials.
- **`main`:** protected by a ruleset that requires a PR, one approval and the `ci` check.

## What counts as a vulnerability

- A way for the agent to run, install or read something the policy blocks.
- A way for the agent to change `.vigia/` or the hooks without a person.
- Project data leaving the machine beyond the package names and versions sent to OSV and the registries.

A false positive, or a rule that misses a new pattern, is a regular issue: use the "New rule or false positive" template.

## What Vigía protects and what it doesn't

Vigía checks every agent action in the IDE hooks, before it happens. It's a policy barrier, not a sandbox. Since the December 7, 2026 audit it covers:

- **Protected configuration:** `.vigia/`, the project and user IDE hooks (`.claude/settings*.json`, `.cursor/hooks.json`, `.github/hooks/`, `~/.copilot/`), `.git/` (including `core.hooksPath`), CI workflows and registry configuration (`.npmrc`, `.yarnrc*`, `.pnpmfile.cjs`, `pip.conf`). The agent can't edit them, can't write, move or delete them from the terminal, and can't turn hooks off with `disableAllHooks` or `chat.useHooks`.
- **Secrets:** `.env` files, keys and anything in `protectedPaths` can't be read with the read tool, `Grep`/`Glob`, MCP tools or a shell program. Symbolic links are resolved, and simple disguises (`.e""nv`, `.e\nv`, `f=.env; cat $f`) are removed before checking.
- **Installs:** packages that don't exist, are too new, run install scripts or have CVEs; unknown registries; sources that skip the registry (git, URLs, `user/repo`); `postinstall` scripts that download or run code.
- **Commands:** `curl | sh` (also through `sudo -E`, `busybox` or `base64 -d`), `chmod 777`, `push --force` to main, `rm -rf /`, `--no-verify`.

Known limits. Closing them takes process isolation (the IDE sandbox, a devcontainer, or a user without access to the secrets):

- Command analysis is heuristic. A script the agent writes to a file and runs later (`python read.py`) isn't inspected inside, `grep -r` on the project root also walks hidden files, and a pipeline that reads every file a listing returns (`Get-ChildItem | ForEach-Object { Get-Content $_ }`) is not followed.
- If `vigia` isn't installed in the project, `npx --no-install` fails and the IDE lets the action through. Check the install with `npx vigia hook claude-code pre-read < /dev/null`, which should answer with a Vigía warning.
- An error before the engine runs (invalid JSON, unknown event) lets the action through with a warning on stderr, so a broken install doesn't block your work.
