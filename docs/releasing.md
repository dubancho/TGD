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
2. For the first publish, add a granular access token with publish rights on the `vigia-tgd` organization as the `NPM_TOKEN` secret of the `npm` environment (**Settings → Environments → npm**). Restrict the environment to the `main` branch and tags `v*`.
3. After the first publish, set up [trusted publishing](https://docs.npmjs.com/trusted-publishers) for `@vigia-tgd/cli` on npmjs.com (repository `dubancho/TGD`, workflow `release.yml`, environment `npm`), delete the `NPM_TOKEN` secret and revoke the token. From then on the workflow publishes with a short-lived OIDC token.
