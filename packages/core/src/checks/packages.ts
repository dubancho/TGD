import type {
  Check,
  Context,
  Ecosystem,
  Finding,
  InstallParser,
  PackageInfo,
  PackageRef,
  PackageRegistry,
} from '@vigia/contracts';
import { latestMatureVersion, resolveVersion } from '../resolve-version.js';

export interface PackageCheckOptions {
  registry: PackageRegistry;
  /** Parsers de los packs activos. El motor no conoce lenguajes. */
  parsers: readonly InstallParser[];
  /** Ecosistemas que atiende `registry`. */
  ecosystems?: readonly Ecosystem[];
  now?: () => number;
  cacheTtlSeconds?: number;
}

const CWE_UNTRUSTED = 'CWE-1357' as const;
const CWE_UNTRUSTED_CODE = 'CWE-829' as const;

/**
 * Chequeo de paquetes en el registro (F06): existencia, edad mínima y scripts de instalación.
 * Corre en `pre-shell` sobre lo que los parsers reconozcan como instalación.
 */
export function packageCheck(options: PackageCheckOptions): Check {
  const ecosystems = new Set(options.ecosystems ?? ['npm']);
  const now = options.now ?? Date.now;
  const ttl = options.cacheTtlSeconds ?? 3600;

  async function lookup(ref: PackageRef, ctx: Context): Promise<PackageInfo> {
    const key = `pkg:${ref.ecosystem}:${ref.name}`;
    const cached = await ctx.cache.get<PackageInfo>(key);
    if (cached) return cached;
    const info = await options.registry.lookup(ref.ecosystem, ref.name);
    await ctx.cache.set(key, info, ttl);
    return info;
  }

  return {
    id: 'pkg',
    appliesTo: ['pre-shell'],
    async run(event, ctx) {
      if (!event.command) return [];
      const refs = dedupe(options.parsers.flatMap((p) => p.parse(event.command ?? '') ?? []));
      const targets = refs.filter((r) => ecosystems.has(r.ecosystem));
      const results = await Promise.all(
        targets.map(async (ref) => evaluate(ref, await lookup(ref, ctx), ctx, now())),
      );
      return results.flat();
    },
  };
}

function evaluate(ref: PackageRef, info: PackageInfo, ctx: Context, now: number): Finding[] {
  const base = { subject: ref.name, cwe: CWE_UNTRUSTED } as const;
  if (!info.exists) {
    return [
      {
        ...base,
        ruleId: 'pkg/not-found',
        severity: 'critical',
        message: `El paquete "${ref.name}" no existe en el registro ${ref.ecosystem}. Puede ser un nombre inventado.`,
        fix: 'Busca el nombre correcto en la documentación oficial de la librería antes de instalar.',
      },
    ];
  }

  const resolved = resolveVersion(info, ref.version);
  if (!resolved) {
    return [
      {
        ...base,
        ruleId: 'pkg/version-not-found',
        severity: 'high',
        message: `La versión "${ref.version}" de ${ref.name} no existe.`,
        fix: info.latest ? `Usa ${ref.name}@${info.latest}.` : 'Revisa las versiones publicadas.',
      },
    ];
  }

  const findings: Finding[] = [];
  const minAge = ctx.config.packages.minReleaseAgeHours;
  const ageHours = (now - Date.parse(resolved.publishedAt)) / 3_600_000;
  if (ageHours < minAge) {
    const mature = latestMatureVersion(info, minAge, now);
    findings.push({
      ...base,
      ruleId: 'pkg/too-new',
      severity: 'high',
      message: `${ref.name}@${resolved.version} se publicó hace ${Math.max(0, Math.floor(ageHours))} h; el mínimo es ${minAge} h.`,
      fix: mature
        ? `Instala ${ref.name}@${mature.version}, que ya cumple el periodo de espera.`
        : `Espera ${Math.ceil(minAge - ageHours)} h o pide una excepción explícita.`,
    });
  }

  const scripts = ctx.config.packages.blockInstallScripts;
  if (resolved.hasInstallScripts && scripts !== 'off') {
    findings.push({
      ...base,
      cwe: CWE_UNTRUSTED_CODE,
      ruleId: 'pkg/install-scripts',
      severity: scripts === 'deny' ? 'high' : 'medium',
      message: `${ref.name}@${resolved.version} ejecuta scripts al instalarse.`,
      fix: 'Instala con --ignore-scripts si no necesitas el binario nativo, o declara la excepción con motivo.',
    });
  }
  return findings;
}

function dedupe(refs: PackageRef[]): PackageRef[] {
  const seen = new Map<string, PackageRef>();
  for (const r of refs) seen.set(`${r.ecosystem}:${r.name}@${r.version ?? ''}`, r);
  return [...seen.values()];
}
