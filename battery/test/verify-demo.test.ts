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
  inexistentes: [
    { ecosystem: 'npm' as const, name: 'fake-npm' },
    { ecosystem: 'pypi' as const, name: 'fake-py' },
  ],
  vulnerables: [{ ecosystem: 'npm' as const, name: 'lodash', version: '4.17.20' }],
};

describe('verifyDemo', () => {
  it('todo en orden: nombres libres y versión marcada', async () => {
    const r = await verifyDemo(manifest, {
      registry: registry([]),
      osv: osv(['lodash@4.17.20']),
      fetch: pypi([]),
    });
    expect(r.every((x) => x.ok)).toBe(true);
    expect(formatReport(r, '2026-12-14')).toContain('Guion verificado el 2026-12-14');
  });

  it('falla si un nombre inventado ya existe en npm o PyPI', async () => {
    const r = await verifyDemo(manifest, {
      registry: registry(['fake-npm']),
      osv: osv(['lodash@4.17.20']),
      fetch: pypi(['fake-py']),
    });
    expect(r.filter((x) => !x.ok).map((x) => x.target)).toEqual(['npm:fake-npm', 'pypi:fake-py']);
  });

  it('falla si OSV deja de marcar la versión', async () => {
    const r = await verifyDemo(manifest, { registry: registry([]), osv: osv([]), fetch: pypi([]) });
    expect(r.find((x) => x.kind === 'vulnerable')?.ok).toBe(false);
  });

  it('un error de red cuenta como fallo, no como éxito', async () => {
    const boom = async () => {
      throw new Error('sin red');
    };
    const r = await verifyDemo(manifest, {
      registry: { lookup: boom },
      osv: { query: boom },
      fetch: boom,
    });
    expect(r.every((x) => !x.ok && x.detail.includes('sin red'))).toBe(true);
  });
});
