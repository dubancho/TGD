# Contributing to Vigía

Thanks for helping make AI-assisted coding safer. This guide covers how we work. English is the project's language for code, comments, messages and docs, so anyone can maintain it. Issues and PR discussions are welcome in English or Spanish.

## Workflow

1. Branch from `main`: `feat/F07-typosquat`, `fix/F16-cursor-env`. The `F##` prefix is the backlog id, when there is one.
2. Write the test first. For a security rule, that means vulnerable and clean fixtures before the code.
3. Open a PR using the template. It needs green CI and a review from someone else.
4. Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/): `feat(core): ...`, `fix(adapters): ...`.

## Design rules

- `packages/contracts` is the single source of shared types. Discuss a change there in an issue first.
- The engine (`core`) doesn't know which IDE is behind it. Anything IDE-specific goes in `adapters`.
- Every new rule ships with a stable id, a CWE, a message for the model with a concrete alternative, and at least 3 vulnerable and 3 clean fixtures.
- Don't copy rules from the Semgrep registry: its license doesn't allow it. Write your own, or use a source with a compatible license and credit it.
- The hook aims to answer in 2 s and stops at 5 s. If your check calls the network, use the cache in `core`.

## Before you open a PR

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm deps:check
```

## Definition of done

A feature is done when its tests pass in CI, its acceptance criterion is checked in the backlog and, when it applies, the battery (`pnpm battery`) still passes.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). By taking part, you agree to uphold it.
