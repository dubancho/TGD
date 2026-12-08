import type { PackageInfo, PackageRegistry } from '@vigia/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  PyPiRegistry,
  RegistryByEcosystem,
  resolveVersion,
  toPypiPackageInfo,
} from '../src/index.js';

const doc = {
  info: { version: '2.32.3' },
  releases: {
    '2.31.0': [
      { upload_time_iso_8601: '2023-05-22T15:12:44.175Z' },
      { upload_time_iso_8601: '2023-05-22T15:12:42.313Z' },
    ],
    '2.32.0': [{ upload_time_iso_8601: '2024-05-20T15:00:00Z', yanked: true }],
    '2.32.3': [{ upload_time_iso_8601: '2024-05-29T15:37:47Z' }],
    '3.0.0rc1': [{ upload_time_iso_8601: '2024-06-01T00:00:00Z' }],
    '0.0.1': [],
  },
};

const respond = (status: number, body: unknown = {}) =>
  vi.fn(async (_url: string, _init?: unknown) => ({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  }));

describe('PyPiRegistry', () => {
  it('reads versions with the date of the first file and skips yanked or empty ones', async () => {
    const fetch = respond(200, doc);
    const info = await new PyPiRegistry({ fetch }).lookup('pypi', 'requests');
    expect(fetch).toHaveBeenCalledWith('https://pypi.org/pypi/requests/json', expect.anything());
    expect(info).toMatchObject({ ecosystem: 'pypi', exists: true, latest: '2.32.3' });
    expect(Object.keys(info.versions).sort()).toEqual(['2.31.0', '2.32.3', '3.0.0rc1']);
    expect(info.versions['2.31.0']?.publishedAt).toBe('2023-05-22T15:12:42.313Z');
    expect(info.versions['2.31.0']?.hasInstallScripts).toBe(false);
  });

  it('404 is a nonexistent package', async () => {
    const info = await new PyPiRegistry({ fetch: respond(404) }).lookup('pypi', 'no-existe-xyz');
    expect(info).toEqual({ ecosystem: 'pypi', name: 'no-existe-xyz', exists: false, versions: {} });
  });

  it('another error propagates (the check fails closed)', async () => {
    await expect(new PyPiRegistry({ fetch: respond(503) }).lookup('pypi', 'x')).rejects.toThrow(
      '503',
    );
  });

  it("doesn't serve npm", async () => {
    await expect(new PyPiRegistry({ fetch: respond(200) }).lookup('npm', 'x')).rejects.toThrow();
  });
});

describe('resolveVersion with PyPI versions', () => {
  const info: PackageInfo = toPypiPackageInfo('django', {
    info: { version: '5.1' },
    releases: {
      '5.0.6': [{ upload_time_iso_8601: '2024-05-07T00:00:00Z' }],
      '5.1': [{ upload_time_iso_8601: '2024-08-07T00:00:00Z' }],
      '5.1.1': [{ upload_time_iso_8601: '2024-09-03T00:00:00Z' }],
      '5.2a1': [{ upload_time_iso_8601: '2025-01-15T00:00:00Z' }],
    },
  });

  it('a two-part version published as is is found', () => {
    expect(resolveVersion(info, '5.1')?.version).toBe('5.1');
  });

  it('an unsupported range falls back to latest', () => {
    expect(resolveVersion(info, '>=4.2')?.version).toBe('5.1');
  });

  it("a prerelease with letters doesn't count as the latest of the series", () => {
    expect(resolveVersion(info, '5')?.version).toBe('5.1.1');
  });

  it('a nonexistent exact version is still undefined', () => {
    expect(resolveVersion(info, '5.1.9')).toBeUndefined();
  });
});

describe('RegistryByEcosystem', () => {
  const fake = (eco: 'npm' | 'pypi'): PackageRegistry => ({
    lookup: async (ecosystem, name) => ({
      ecosystem,
      name,
      exists: eco === ecosystem,
      versions: {},
    }),
  });

  it('routes each ecosystem to its registry', async () => {
    const r = new RegistryByEcosystem({ npm: fake('npm'), pypi: fake('pypi') });
    expect((await r.lookup('npm', 'a')).exists).toBe(true);
    expect((await r.lookup('pypi', 'a')).exists).toBe(true);
    expect(r.ecosystems).toEqual(['npm', 'pypi']);
  });

  it('an ecosystem without a registry fails', async () => {
    await expect(
      new RegistryByEcosystem({ npm: fake('npm') }).lookup('pypi', 'a'),
    ).rejects.toThrow();
  });
});
