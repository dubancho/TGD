/** Regla de dependencias: contracts <- core <- cli; adapters y packs solo hacia contracts/core. */
module.exports = {
  forbidden: [
    {
      name: 'contracts-sin-dependencias',
      severity: 'error',
      from: { path: '^packages/contracts' },
      to: { path: '^(packages|packs)/(?!contracts)' },
    },
    {
      name: 'core-no-conoce-ides',
      severity: 'error',
      from: { path: '^packages/core' },
      to: { path: '^packages/(adapters|cli)' },
    },
    {
      name: 'adapters-no-deciden',
      severity: 'error',
      from: { path: '^packages/adapters' },
      to: { path: '^(packages/cli|packs)' },
    },
    {
      name: 'packs-solo-contratos',
      severity: 'error',
      from: { path: '^packs' },
      to: { path: '^packages/(?!contracts)' },
    },
  ],
};
