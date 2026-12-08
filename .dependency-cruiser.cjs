/** Dependency rules: contracts <- core <- cli; adapters and packs only point to contracts/core. */
module.exports = {
  forbidden: [
    {
      name: 'contracts-has-no-dependencies',
      severity: 'error',
      from: { path: '^packages/contracts' },
      to: { path: '^(packages|packs)/(?!contracts)' },
    },
    {
      name: 'core-knows-no-ides',
      severity: 'error',
      from: { path: '^packages/core' },
      to: { path: '^packages/(adapters|cli)' },
    },
    {
      name: 'adapters-do-not-decide',
      severity: 'error',
      from: { path: '^packages/adapters' },
      to: { path: '^(packages/cli|packs)' },
    },
    {
      name: 'packs-only-use-contracts',
      severity: 'error',
      from: { path: '^packs' },
      to: { path: '^packages/(?!contracts)' },
    },
  ],
};
