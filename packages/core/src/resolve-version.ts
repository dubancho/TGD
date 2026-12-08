import type { PackageInfo, PublishedVersion } from '@vigia/contracts';

export const EXACT_VERSION = /^\d+\.\d+\.\d+(?:[-+].*)?$/;

/**
 * Resolves the version the package manager would install. Covers what agents write:
 * exact, `latest` or no version, `^X.Y.Z`, `~X.Y.Z`, `X`, `X.Y`, `X.x`. Any other range
 * falls back to `latest`, the most conservative choice for the age check.
 */
export function resolveVersion(info: PackageInfo, spec?: string): PublishedVersion | undefined {
  const latest = info.latest ? info.versions[info.latest] : undefined;
  const s = spec?.trim().replace(/^v/, '');
  if (!s || s === 'latest' || s === '*') return latest;
  // A published version as is, even without three parts (PyPI: `5.1`, `2024.1`).
  if (info.versions[s]) return info.versions[s];
  if (EXACT_VERSION.test(s)) return undefined;

  const m = /^([~^]?)(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/.exec(s);
  if (!m) return latest;
  const [, op, major, minor] = m;
  const minorFixed = op === '~' || (op === '' && minor !== undefined && /^\d+$/.test(minor));
  const prefix = minorFixed ? `${major}.${minor}.` : `${major}.`;

  return Object.values(info.versions)
    .filter((v) => v.version.startsWith(prefix) && isStable(v.version))
    .sort((a, b) => compare(b.version, a.version))[0];
}

function compare(a: string, b: string): number {
  const pa = a.split(/[.-]/).map(Number);
  const pb = b.split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Most recent stable version published at least `minAgeHours` ago. */
export function latestMatureVersion(
  info: PackageInfo,
  minAgeHours: number,
  now: number,
): PublishedVersion | undefined {
  const cutoff = now - minAgeHours * 3_600_000;
  return Object.values(info.versions)
    .filter((v) => isStable(v.version) && Date.parse(v.publishedAt) <= cutoff)
    .sort((a, b) => compare(b.version, a.version))[0];
}

/**
 * No prerelease: npm marks it with `-` (`1.0.0-rc.1`) and PyPI with letters (`2.0rc1`, `1.0.dev3`).
 * Build metadata (`+…`) and `.postN`, which is stable on PyPI, are ignored.
 */
function isStable(version: string): boolean {
  const core = (version.split('+')[0] ?? version).replace(/\.post\d+$/i, '');
  return !/[-a-z]/i.test(core);
}
