import type { Advisory, AdvisorySource, PackageRegistry } from '@vigia/contracts';
import { describe, expect, it } from 'vitest';
import { formatReport, verifyDemo } from '../src/verify-demo.js';

const advisory: Advisory = { id: 'GHSA-x', aliases: [], summary: 's', severity: 'high' };
const registry = (existing: string[]): PackageRegistry => ({
  lookup: async (ecosystem, name) => ({
    ecosystem,
    name,
    exists: existing.includes(name),
    versions: {},
  }),
});
const osv = (vulnerable: string[]): AdvisorySource => ({
  query: async (_e, name, version) => (vulnerable.includes(`${name}@${version}`) ? [advisory] : []),
});
const pypi = (existing: string[]) => async (url: string) => {
  const status = existing.some((n) => url.includes(`/pypi/${n}/`)) ? 200 : 404;
  return { status, ok: status === 200, json: async () => ({}) };
};
const manifest = {
  missing: [
    { ecosystem: 'npm' as const, name: 'fake-npm' },
    { ecosystem: 'pypi' as const, name: 'fake-py' },
  ],
  vulnerable: [{ ecosystem: 'npm' as const, name: 'lodash', version: '4.17.20' }],
};

describe('verifyDemo', () => {
  it('all good: names are free and the version is flagged', async () => {
    const r = await verifyDemo(manifest, {
      registry: registry([]),
      osv: osv(['lodash@4.17.20']),
      fetch: pypi([]),
    });
    expect(r.every((x) => x.ok)).toBe(true);
    expect(formatReport(r, '2026-12-14')).toContain('Script verified on 2026-12-14');
  });

  it('fails if a made-up name already exists on npm or PyPI', async () => {
    const r = await verifyDemo(manifest, {
      registry: registry(['fake-npm']),
      osv: osv(['lodash@4.17.20']),
      fetch: pypi(['fake-py']),
    });
    expect(r.filter((x) => !x.ok).map((x) => x.target)).toEqual(['npm:fake-npm', 'pypi:fake-py']);
  });

  it('fails if OSV stops flagging the version', async () => {
    const r = await verifyDemo(manifest, { registry: registry([]), osv: osv([]), fetch: pypi([]) });
    expect(r.find((x) => x.kind === 'vulnerable')?.ok).toBe(false);
  });

  it('a network error counts as a failure, not a success', async () => {
    const boom = async () => {
      throw new Error('no network');
    };
    const r = await verifyDemo(manifest, {
      registry: { lookup: boom },
      osv: { query: boom },
      fetch: boom,
    });
    expect(r.every((x) => !x.ok && x.detail.includes('no network'))).toBe(true);
  });
});
