# Releasing

The CLI is published to npm as **`@vigia-tgd/cli`** (the command is `vigia`) from GitHub Actions, with [provenance](https://docs.npmjs.com/generating-provenance-statements), so anyone can check that the package was built from this repository.

## How the package is built

The other workspace packages (`@vigia/core`, `@vigia/adapters`, the packs and the templates) aren't published on their own. `pnpm release:pack` bundles the CLI into a single file with esbuild and writes the publishable package to `packages/cli/release/`:

```text
dist/bin.js     the CLI and every @vigia/* package
tgd/, ide/      the templates `vigia init` copies
package.json    runtime dependencies: oxc-parser, web-tree-sitter, tree-sitter-python
```

`pnpm release:smoke` installs that package in an empty project, the way a user would, and checks `--version`, `--help` and a blocked `.env` read. CI runs both on every PR.

## Publishing a version

1. Update `version` in `packages/cli/package.json` and move the `Unreleased` entries in `CHANGELOG.md` under that version. Merge the PR.
2. Create a GitHub release from `main` with the tag `v<version>` (for example `v0.1.0`).
3. The `Release` workflow checks that the tag matches the version, runs the full checks and the smoke test, and publishes to npm.

## One-time setup

1. On [npmjs.com](https://www.npmjs.com), with two-factor authentication on, create the free organization `vigia-tgd`, which owns the `@vigia-tgd` scope. The unscoped name `vigia` is rejected by npm as too similar to `bigi` and `pinia`, and the `vigia` scope is taken.
2. Set up [trusted publishing](https://docs.npmjs.com/trusted-publishers) for `@vigia-tgd/cli` on npmjs.com: publisher GitHub Actions, repository `dubancho/TGD`, workflow `release.yml`, environment `npm`, and check **Allow npm publish**. Restrict the `npm` environment to tags `v*`.
3. Under **Publishing access**, pick *Require two-factor authentication and disallow bypass 2fa tokens*. The workflow publishes with a short-lived OIDC token, so no npm token is stored as a secret. Version 0.1.0 was the only one published with a granular token, which has been revoked.
