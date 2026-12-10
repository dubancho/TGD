# @vigia-tgd/rules

Threat-intelligence rules for [Vigía](https://github.com/dubancho/TGD), security guardrails for AI coding agents.

This package holds data only: a `rules.json` with shell-command patterns, code patterns and blocked packages. Vigía ships a copy, and `vigia update` downloads the latest one into `.vigia/rules/`, so the rules can change without a new release of the engine.

Rules only add restrictions. A rule can make Vigía block or warn about something; no rule can allow an action or turn a check off.

See [docs/threat-intel.md](https://github.com/dubancho/TGD/blob/main/docs/threat-intel.md) for how rules are added.
