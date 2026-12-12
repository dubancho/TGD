<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/banner.jpg">
    <img src="docs/assets/banner.webp" alt="Vigía: security your AI agent can't skip" width="100%">
  </picture>
</p>

<h1 align="center">Vigía: security guardrails for AI coding agents</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/@vigia-tgd/cli"><img src="https://img.shields.io/npm/v/@vigia-tgd/cli?color=14B8A6&label=npm" alt="npm version"></a>
  <a href="https://github.com/dubancho/TGD/actions/workflows/ci.yml"><img src="https://github.com/dubancho/TGD/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/dubancho/TGD"><img src="https://api.scorecard.dev/projects/github.com/dubancho/TGD/badge" alt="OpenSSF Scorecard"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-14B8A6.svg" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522-0B3B5C.svg" alt="Node.js 22 or later">
  <img src="https://img.shields.io/badge/status-MVP%20in%20progress-F59E0B.svg" alt="Status: MVP in progress">
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-14B8A6.svg" alt="PRs welcome"></a>
</p>

<p align="center">
  <b>English</b> · <a href="README.es.md">Español</a>
</p>

**Vigía** is an open source security tool for AI coding agents. It turns your security rules into real blocks inside the IDE. When the agent in GitHub Copilot, Cursor or Claude Code tries to install a package that doesn't exist, write concatenated SQL or read your `.env`, Vigía stops the action, tells the agent why, and gives it a safe alternative, so the agent fixes itself in the same session.

Vigía is the reference tool of **TGD (Threat-Gated Development)**, a security methodology for building software with AI agents.

> [!NOTE]
> Vigía is under active development and published on npm as [`@vigia-tgd/cli`](https://www.npmjs.com/package/@vigia-tgd/cli). The MVP ships on **December 15, 2026**.

## Why Vigía

Coding with agents is fast, and that speed is exactly why insecure code slips through. Three problems keep coming back:

- **Hallucinated packages.** The model invents a package name. Someone registers it on npm or PyPI with malicious code, and the agent installs it without hesitation (*slopsquatting*).
- **Known vulnerabilities.** String-built SQL, `eval`, hardcoded secrets, disabled TLS. Old patterns that agents keep repeating.
- **Rules that get ignored.** IDE instructions, Spec Kit or Kiro guide the agent with text. The agent can read them and still not follow them.

Great scanners already exist (OSV, Socket, Snyk, Aikido), but the agent only uses them if it wants to. Vigía doesn't replace them. It sits where the agent **acts**, in the IDE hooks, and enforces the policy there.

## What it blocks

| | The agent can't | Prevents |
| :---: | --- | --- |
| <img src="docs/assets/icons/package.svg" width="28" alt=""> | Install a package that doesn't exist, is a typosquat, is less than 48 h old, has known CVEs, or comes from git or a raw URL | Slopsquatting, [CWE-1357](https://cwe.mitre.org/data/definitions/1357.html) |
| <img src="docs/assets/icons/terminal.svg" width="28" alt=""> | Run `curl \| sh`, `chmod 777`, `git push --force` to main or `git commit --no-verify` | [CWE-494](https://cwe.mitre.org/data/definitions/494.html), privilege escalation |
| <img src="docs/assets/icons/key.svg" width="28" alt=""> | Read `.env` files, private keys or credentials, with any tool or shell command | Secret leaks, [CWE-552](https://cwe.mitre.org/data/definitions/552.html) |
| <img src="docs/assets/icons/code.svg" width="28" alt=""> | Write concatenated SQL, `eval`, shell commands with user input, unsafe `innerHTML`, hardcoded secrets, `rejectUnauthorized: false` or weak password hashing | CWE-89, 95, 78, 79, 798, 295, 916 |
| <img src="docs/assets/icons/lock.svg" width="28" alt=""> | Edit, move or delete `.vigia/`, the IDE hooks, `.git/` or CI | Turning the protection off |
| <img src="docs/assets/icons/plan.svg" width="28" alt=""> | Edit `src/` before a `specs/<feature>/plan.md` exists | Skipping the spec |

When Vigía blocks an action, the agent gets a reason and a concrete way forward:

```text
Vigía (TGD) blocked this action. Don't repeat it as is; apply the alternative:
[typosquat/near-popular] "expresss" looks like "express", a widely used package. It may be a
typo or a malicious package. → If you meant express, install express.
```

## How it works

```mermaid
flowchart LR
    IDE["Agent in the IDE<br/>Copilot · Cursor · Claude Code"] -- hook event --> A[Adapter]
    A --> M["Vigía engine<br/>checks + decision"]
    M -- allow / deny + reason --> A
    A -- response --> IDE
    M --> P["Language packs<br/>JS/TS · Python"]
    M --> S["Sources<br/>npm / PyPI registry · OSV.dev"]
    G["pre-commit and CI"] --> M
```

1. The agent tries to run a command, edit a file or read one.
2. The IDE hook hands the event to Vigía.
3. The engine runs the checks that apply and decides `allow` or `deny`. The target is under 2 seconds, with a hard limit of 5.
4. When it blocks, the model receives the reason and a concrete alternative.
5. The pre-commit hook repeats the checks on the staged diff, in case something got past the IDE (for example, cloud agent sessions).

## Quick start

You need Node.js 22 or later. Install Vigía in the project, so the IDE hooks find it, then set it up:

```bash
npm install --save-dev @vigia-tgd/cli     # or: pnpm add -D @vigia-tgd/cli
npx vigia init
```

`init` detects your stack and your IDEs, and adds:

```text
.vigia/config.yaml          policy: thresholds, exceptions, sources
.vigia/constitution.md      the project's security principles
specs/_templates/           spec and plan templates with TGD sections
.github/hooks/vigia.json    Copilot hooks (VS Code)
.cursor/hooks.json          Cursor hooks
.claude/settings.json       Claude Code hooks
.git/hooks/pre-commit       runs vigia check on the staged diff
```

It's safe to run again: files you changed aren't overwritten (Vigía writes a `.vigia-new` copy next to them), and only Vigía's own entries in the hook files are replaced.

The hooks are active right away. Two more commands:

```bash
npx vigia check     # check the staged diff (used by the pre-commit hook)
npx vigia report    # summary of what was blocked in each session
npx vigia update    # download the latest rules pack (@vigia-tgd/rules)
```

## Supported IDEs

| IDE | Mechanism | Status |
| --- | --- | --- |
| VS Code + GitHub Copilot | `.github/hooks/*.json` (agent hooks, in preview) | MVP |
| Cursor | `.cursor/hooks.json` | MVP |
| Claude Code | `.claude/settings.json` | MVP |

Cloud agent sessions don't always load local hooks. The pre-commit hook and the GitHub Action are the safety net for those cases: the Action checks every PR, annotates each finding on its line and fails on `high` or `critical`. Copy [`docs/examples/github-action.yml`](docs/examples/github-action.yml) to `.github/workflows/vigia.yml` to use it.

## Configuration

```yaml
# .vigia/config.yaml (only a person edits this file; the agent can't)
packs: [js]                   # detected automatically; code rules for .py, .ts… always run by file
packages:
  minReleaseAgeHours: 48
  blockInstallScripts: warn   # deny | warn | off
  allow: []                   # versioned exceptions, each with a reason
rules:
  disabled: []                # rule ids that don't apply to the project
  maxAgeDays: 30              # check and report say when the rules pack is older; 0 = off
phase:
  protectedDirs: [src/]       # not editable without specs/<feature>/plan.md
protectedPaths: [.env, .env.*, "**/*.pem", "**/id_rsa*", .vigia/**]
sources:
  osv: true
  osvCacheHours: 24          # how long an OSV answer is reused; 0 = always ask
```

## The methodology: TGD

**Threat-Gated Development** is a security layer that sits on top of the methodology you already use (spec-driven, test-first or otherwise). Those methodologies decide *how* you build. TGD decides *what the agent is allowed to do* and *when a change is safe to close*.

| Principle | In practice |
| --- | --- |
| Restriction over instruction | If a rule matters, it's a hook, a test or a CI check, not a line in the prompt |
| Abuse first | Every story starts with an abuse case and its failing test |
| Declared surface | The plan lists dependencies, endpoints and sensitive data; anything undeclared is blocked |
| Least privilege for the agent | It doesn't read secrets, publish, or touch the controls |
| Evidence to close | "Done" means green checks, not the model's word |
| Explicit exceptions | Only a person can skip a gate, and the reason is logged |

Read the 5-minute guide in [`docs/tgd-guide.md`](docs/tgd-guide.md) and the full reference in [`docs/tgd.md`](docs/tgd.md).

## Project structure

```text
packages/
  contracts/    shared types: HookEvent, Finding, Decision, Check, Pack
  core/         engine: runs checks, decides, builds the message, caches and logs
  cli/          vigia init | hook | check | report
  adapters/     IDE ⇄ contracts translation: copilot · cursor · claude-code
  templates/    constitution, spec and plan templates, IDE instructions
  rules/        threat-intelligence rules pack, published as @vigia-tgd/rules
packs/
  js/           JS/TS rules, npm/pnpm/yarn/bun parser, vulnerable and clean fixtures
  python/       Python rules, pip/uv/poetry parser, fixtures
battery/        adversarial and clean prompts with expected results
action/         GitHub Action (vigia check on every PR, with annotations)
docs/           methodology, architecture, IDE payloads and ADRs
```

The dependency rule is strict and checked in CI:

```text
contracts  ←  core  ←  cli
    ↑          ↑
  packs     adapters
```

`core` doesn't know which IDE is behind it, `adapters` only translate, and `packs` only know `contracts`, so a new language never touches the engine.

## Development

```bash
pnpm install
pnpm test           # Vitest across all packages
pnpm lint           # Biome
pnpm typecheck
pnpm deps:check     # dependency rules
pnpm battery        # clean battery: latency and false blocks (--warm: with Vigía's cache filled)
```

To add a language, create a pack in `packs/<language>` that implements `Pack` from `@vigia/contracts`: a detector, its rules and an install-command parser. Every rule needs at least 3 vulnerable and 3 clean fixtures.

Rules are our own and run on each language's AST: `oxc-parser` for JS/TS and `web-tree-sitter` for Python (see [ADR 0001](docs/adr/0001-opengrep-or-ast.md)). We don't copy rules from the Semgrep registry, because its license doesn't allow it in products like this one.

## Roadmap

- **MVP (Dec 15, 2026):** JS/TS and initial Python, Copilot, Cursor and Claude Code, pre-commit, GitHub Action.
- **Phase 2:** updatable threat intelligence (in progress: rules pack and `vigia update`, see [`docs/threat-intel.md`](docs/threat-intel.md)), the full TGD phase machine, a Spec Kit extension, an MCP server, optional sources (Socket, Aikido, Snyk), Java and complete Python packs.
- **Phase 3:** VS Code extension, PHP, Go and .NET packs, community pack registry.

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md). In short: branch from `main`, open a PR with tests, and get a review from someone else. This repo uses Vigía too, so your agents go through its hooks.

## Security

Found a way around Vigía? Please don't open a public issue. Follow [`SECURITY.md`](SECURITY.md), which also lists what Vigía protects and its known limits.

## License

[MIT](LICENSE) © 2026 Vigía contributors.

<p align="center">
  <img src="docs/assets/logo.svg" width="48" alt="Vigía logo">
</p>
