import type { PackageInfo, PublishedVersion } from '@vigia/contracts';

const EXACT = /^\d+\.\d+\.\d+(?:[-+].*)?$/;

/**
 * Resuelve la versión que instalaría el gestor. Cubre los casos que escriben los agentes:
 * exacta, `latest` o sin versión, `^X.Y.Z`, `~X.Y.Z`, `X`, `X.Y`, `X.x`. Cualquier otro rango
 * cae en `latest`, que es lo más conservador para el chequeo de edad.
 */
export function resolveVersion(info: PackageInfo, spec?: string): PublishedVersion | undefined {
  const latest = info.latest ? info.versions[info.latest] : undefined;
  const s = spec?.trim().replace(/^v/, '');
  if (!s || s === 'latest' || s === '*') return latest;
  if (EXACT.test(s)) return info.versions[s];

  const m = /^([~^]?)(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/.exec(s);
  if (!m) return latest;
  const [, op, major, minor] = m;
  const minorFixed = op === '~' || (op === '' && minor !== undefined && /^\d+$/.test(minor));
  const prefix = minorFixed ? `${major}.${minor}.` : `${major}.`;

  return Object.values(info.versions)
    .filter((v) => v.version.startsWith(prefix) && !v.version.includes('-'))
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

/** Versión estable más reciente con al menos `minAgeHours` de publicada. */
export function latestMatureVersion(
  info: PackageInfo,
  minAgeHours: number,
  now: number,
): PublishedVersion | undefined {
  const cutoff = now - minAgeHours * 3_600_000;
  return Object.values(info.versions)
    .filter((v) => !v.version.includes('-') && Date.parse(v.publishedAt) <= cutoff)
    .sort((a, b) => compare(b.version, a.version))[0];
}
