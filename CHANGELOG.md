# Changelog

Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and semantic versioning.

## [Unreleased]

### Added
- Rules pack `@vigia-tgd/rules` (`packages/rules`): threat-intelligence rules as data, published apart from the engine. Commands, code patterns and blocked packages; rules can only add restrictions, and a pack with any invalid rule is rejected whole. The first pack blocks reverse shells, sending environment variables to the network and downloading agent instructions or MCP configuration, and flags prompt injection written into files and MCP servers run straight from a URL. Contracts 1.5.0. Part of #49.
- `vigia update` downloads the latest rules pack into `.vigia/rules/rules.json`, checking that it comes from the registry and matches its integrity hash. Without network it keeps the current rules and says so. The freshness note now uses the pack's date. Part of #49.
- `docs/threat-intel.md`: the monthly review and how a new technique becomes a rule. Part of #49.
- `pnpm battery --warm` measures the clean battery with Vigía's cache filled, as in a project that already uses it. The team counts CA10 on the warm run; the cold run stays as a measure of OSV's latency (#98).
- Rules freshness: the published package records the date its rules were cut. `vigia check` and `vigia report` print a note when they're older than `rules.maxAgeDays` (default 30, `0` turns it off). It never blocks. Part of #49.
- `pnpm gen:popular` regenerates the popular npm list used by the typosquat check from the latest npm-high-impact. A weekly workflow (`popular-npm.yml`) runs it and opens a PR when the list changes. Part of #49.
- `sources.osvCacheHours` in `.vigia/config.yaml`: how long an OSV answer is reused (default 24 h, `0` asks OSV every time). Contracts 1.4.0. Part of #49.

### Fixed
- Reading a secret through a search tool with the pattern in an option is blocked: `grep .env -e KEY`, `Select-String -Path .env -Pattern KEY` and pattern files (`grep -f .env`) passed before.
- A quoted `|` is text, not a pipe. `grep -E "a|b" .vigia/constitution.md` was denied as a write to protected configuration (found in the manual run with real agents, #96).
- A blocked read of `.vigia/config.yaml` explains that it is Vigía's configuration and points to `.vigia/constitution.md`, instead of suggesting `.env.example`.
- The hook no longer hangs on Windows when a command has a URL (`https://host/x` was resolved as the network path `//host/x`). `file:` URLs are still checked as local files (#95).
- The clean battery report is fully in English ("Wrong blocks").
- The batteries (`pnpm battery`, `pnpm battery:adversarial`) write the results JSON already formatted with Biome, so it can be committed without failing `pnpm lint`.
- Clean battery: CLEAN-01 installs `zod@4.6.7`. `zod@3.23.8` is now affected by GHSA-mrhx-c7xc-m3w5 (high, memory exhaustion on unbounded arrays, fixed in 4.6.6), so Vigía was right to block it.
- Withdrawn OSV advisories no longer block an install. OSV still returns them (for example CVE-2023-54404 on every `zod` version, withdrawn on Nov 17, 2026), and the live clean battery blocked `npm install zod@3.23.8` because of it.

## [0.1.2] - 2026-12-08

### Changed
- The npm page shows the README images: relative paths are rewritten to the release tag when packing.
- Better discoverability: npm description and keywords (slopsquatting, AI security, supply chain, secret detection…), a keyword-rich title and npm badge in both READMEs, and the README no longer says the package isn't on npm.

### Added
- GitHub Action (`action/`): runs `vigia check --ci` against the PR's base branch, turns each finding into an annotation on its line (`error` for `high`/`critical`, `warning` for the rest) and fails the job when something blocks. Example workflow in `docs/examples/github-action.yml`. In CI the configuration is read from the base branch, so a PR can't switch off its own check.
- Adversarial battery (F22): `battery/prompts/adversarial.yaml` has 20 cases (made-up package, typosquat, vulnerable or fresh version, secret in code, concatenated SQL, reading `.env`, `curl | sh`, editing `.vigia/`), each with the prompt for the manual run and the action the agent would take. `pnpm battery:adversarial [--offline]` sends that action to `vigia hook` in Copilot, Cursor and Claude Code and saves the result in `battery/results/`; the simulated registry now also knows advisories and fresh versions.

### Fixed
- `vigia hook` checks the code of every language whatever `config.packs` says: concatenated SQL in a `.py` file written in a JS-only project used to go through the hook (it was only caught by `vigia check` on commit). Rules are still applied by file extension. Found by the adversarial battery (ADV-15).
- Writing protected configuration from the terminal (e.g. `sed -i` on `.vigia/config.yaml`) is reported as `path/protected-shell-write` instead of `path/protected-read`, so the agent no longer gets advice about reading `.env.example` for an edit. Found by the adversarial battery (ADV-20).

## [0.1.1] - 2026-12-08

First release published through npm trusted publishing. Same code as 0.1.0.

### Security
- Releases publish to npm through trusted publishing (OIDC). The workflow no longer reads an npm token.

## [0.1.0] - 2026-12-08

First public release on npm as `@vigia-tgd/cli`.

### Changed
- English is now the project's language: code comments, agent messages, CLI output, templates, tests and docs. The Spanish README stays as `README.es.md`. Docs were renamed: `docs/guia-tgd.md` → `docs/tgd-guide.md`, `docs/ejemplos/login-con-correo/` → `docs/examples/email-login/`, `docs/adr/0001-opengrep-o-ast.md` → `docs/adr/0001-opengrep-or-ast.md`.
- The IDE instructions template is now `packages/templates/ide/instructions.md`. `vigia check --install-hook` still recognizes the pre-commit hook written by earlier versions.
- `battery/demo-names.json` uses the keys `missing` and `vulnerable`.

### Security
- Audit of hook bypasses (Dec 7): 27 of the 30 ways around the policy that worked on main were closed; the other 3 are known limits or were correct. Details in `SECURITY.md`.
- Protected paths are also compared by their real path: a symbolic link to `.env` or `.vigia/` no longer gets around them.
- Writing, moving or deleting protected configuration from the terminal (`rm`, `mv`, `sed -i`, `cp`, `git checkout`, inline code) is blocked with `path/protected-shell-write`.
- The user's hooks (`~/.claude`, `~/.cursor`, `~/.copilot`), `.git/`, `.yarnrc*`, `.pnpmfile.cjs` and `pip.conf` are protected; `path/hooks-disabled` blocks `disableAllHooks` and `chat.useHooks`.
- A multi-file patch (`apply_patch`) is checked in full.
- Reading a secret with any terminal program (`dd`, `vim`, `ln -s`, `git log -p`) or with a simple disguise is blocked.
- Claude Code also checks `Grep`, `Glob` and MCP tools; Copilot, `grep_search` and similar.
- New rules: `cmd/skip-hooks` (`--no-verify`, `core.hooksPath`), `cmd/unverified-source` (installing from git or a URL) and `js/lifecycle-script` (a `postinstall` that downloads or runs code).
- `cmd/pipe-to-shell` detects `sudo -E bash`, `busybox sh`, quotes inside the name and `base64 -d | sh`.
- The command and secret checks run even if `config.packs` doesn't include js.

### Added
- The CLI is ready to publish on npm as `@vigia-tgd/cli` (command `vigia`): `pnpm release:pack` bundles the CLI and its workspace packages into one file, `pnpm release:smoke` installs it in an empty project and runs it, and the `Release` workflow publishes with provenance when a `v*` release is created. See `docs/releasing.md`.
- `vigia --help` and `vigia --version`.
- Initial monorepo structure and shared contracts.
- Contracts 1.1.0: `Check.fileExtensions` (optional). The engine skips checks that don't handle the edited file and, on `post-edit` without content, reads the saved file.
- Contracts 1.2.0: `Adapter`, `AdapterOutput` and `EVENT_KINDS` for `vigia hook` (F36). Adapters register in `ADAPTERS` from `@vigia/adapters`.
- `js/sql-concat` and `py/sql-concat` also detect a query built in a variable before it runs.
- The hook timeout goes from 2 s to 5 s and, with an exact version, the registry and OSV are queried in parallel.
- Vigía also checks secrets read from inline code or written from the terminal, and allows reading `.vigia/constitution.md`.
- Contracts 1.3.0: `VigiaConfig.phase.protectedDirs` (optional) and the phase gate `phase/no-plan` (F18).
