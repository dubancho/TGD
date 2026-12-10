# Threat intelligence

Vigía's checks age. OSV is queried live, so new CVEs and `MAL-…` advisories reach every install on their own. Everything else (how agents get tricked, new ways to slip past a hook, packages that turn malicious before an advisory exists) needs people to watch for it and turn it into rules.

Those rules live in **`@vigia-tgd/rules`** (`packages/rules/rules.json`), published apart from the engine. Each Vigía build ships a copy, and `vigia update` downloads the latest one into `.vigia/rules/rules.json`, so a project gets new rules without a new engine.

## What a rule can do

A rules pack is data, never code, and it can only add restrictions:

| Section | Matches | Example |
| --- | --- | --- |
| `commands` | the shell command on `pre-shell`, as written and without quotes | `intel/reverse-shell` |
| `code` | the content the agent writes, optionally by file extension | `intel/mcp-server-from-url` |
| `packages` | packages an install command adds, every version or exact ones | a hijacked release |

No rule can allow an action, change a severity of another rule or turn a check off. The bundled pack and the downloaded pack both apply, so a downloaded pack can't remove what shipped with Vigía.

The engine validates every pack before using it and rejects it whole on any error: ids outside `intel/`, regular expressions that don't compile or can backtrack badly (nested quantifiers, backreferences), texts over 500 characters or with control characters, and unknown fields' values. `vigia update` also checks that the tarball comes from the registry and matches the `sha512` integrity the registry publishes. The rules come from the same npm account and workflow as the CLI, with provenance, so they need no more trust than the engine itself.

## Monthly review

On the first working day of each month, someone on the team spends an hour on these sources:

- **OWASP Top 10 for LLM applications** and the OWASP agentic AI threats list: new prompt injection and tool misuse patterns.
- **Security advisories** of GitHub Copilot, Cursor and Claude Code, and the changelogs of their hook formats.
- **OpenSSF Malicious Packages** (`ossf/malicious-packages`) and OSV: campaigns that target AI agents or that OSV doesn't cover yet.
- Reports of bypasses received through `SECURITY.md`.

The outcome is a short note in the PR that bumps the pack, even when nothing changed, so the `cutDate` keeps meaning "reviewed on".

## Turning a technique into a rule

1. Write the rule in `packages/rules/rules.json` with an `intel/<name>` id, a message addressed to the agent and a `fix` it can apply.
2. Add at least one case that must be blocked and one that must pass to `packages/rules/test/rules.test.ts`.
3. If an agent can be talked into it, add a prompt to `battery/prompts/adversarial.yaml`.
4. Bump `version` and `cutDate` in `rules.json`, and add a line to the `CHANGELOG.md`.
5. After the merge, create a GitHub release with the tag `rules-v<version>`. The `Release` workflow publishes `@vigia-tgd/rules`; users get it with `npx vigia update`.

A rule that needs logic a pattern can't express (an AST, a lookup) belongs in a pack in `packs/` and ships with the next engine release.
