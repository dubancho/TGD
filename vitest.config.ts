import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = (p: string) => fileURLToPath(new URL(`${p}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@vigia/contracts': src('./packages/contracts'),
      '@vigia/core': src('./packages/core'),
      '@vigia/adapters': src('./packages/adapters'),
      '@vigia/templates': src('./packages/templates'),
      '@vigia/rules': src('./packages/rules'),
      '@vigia/pack-js': src('./packs/js'),
      '@vigia/pack-python': src('./packs/python'),
    },
  },
  test: {
    include: [
      'packages/*/test/**/*.test.ts',
      'packs/*/test/**/*.test.ts',
      'battery/test/**/*.test.ts',
    ],
  },
});
