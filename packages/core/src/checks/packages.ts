import type {
  Advisory,
  AdvisorySource,
  Check,
  Context,
  Ecosystem,
  Finding,
  InstallParser,
  PackageInfo,
  PackageRef,
  PackageRegistry,
} from '@vigia/contracts';
import { compareVersions } from '../osv.js';
import { EXACT_VERSION, latestMatureVersion, resolveVersion } from '../resolve-version.js';

export interface PackageCheckOptions {
  registry: PackageRegistry;
  /** Fuente de vulnerabilidades (OSV). Se consulta si `config.sources.osv` está activo. */
  advisories?: AdvisorySource;
  /** Parsers de los packs activos. El motor no conoce lenguajes. */
  parsers: readonly InstallParser[];
  /** Ecosistemas que atiende `registry`. */
  ecosystems?: readonly Ecosystem[];
  now?: () => number;
  cacheTtlSeconds?: number;
}

const CWE_UNTRUSTED = 'CWE-1357' as const;
const CWE_UNTRUSTED_CODE = 'CWE-829' as const;
const CWE_VULNERABLE = 'CWE-1395' as const;
const SEVERITY_ORDER = ['low', 'medium', 'high', 'critical'] as const;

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

  async function advisoriesFor(
    ref: PackageRef,
    version: string,
    ctx: Context,
  ): Promise<Advisory[]> {
    if (!options.advisories || !ctx.config.sources.osv) return [];
    const key = `osv:${ref.ecosystem}:${ref.name}@${version}`;
    const cached = await ctx.cache.get<Advisory[]>(key);
    if (cached) return cached;
    // Margen propio menor al presupuesto del evento: si OSV tarda, el check no vence entero
    // (lo que bloquearía por la falla cerrada del registro) sino que avisa y sigue.
    const deadline = Math.floor(ctx.config.timeoutMs * 0.6);
    const found = await withDeadline(
      options.advisories.query(ref.ecosystem, ref.name, version),
      deadline,
    );
    await ctx.cache.set(key, found, 24 * 3600);
    return found;
  }

  /** OSV en falla abierta: si no responde, se instala con advertencia. */
  async function vulnStep(ref: PackageRef, version: string, ctx: Context): Promise<Finding[]> {
    try {
      return vulnFindings(ref, version, await advisoriesFor(ref, version, ctx));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return [
        {
          ruleId: 'pkg/osv-unavailable',
          severity: 'medium',
          subject: ref.name,
          message: `No se pudo verificar CVE de ${ref.name}@${version} (${reason}).`,
          fix: `Cuando haya conexión, corre \`vigia check\` o revisa ${ref.name}@${version} en osv.dev.`,
        },
      ];
    }
  }

  return {
    id: 'pkg',
    appliesTo: ['pre-shell'],
    // Decisión del equipo (modo mixto): si no se puede confirmar que el paquete existe, se bloquea.
    // OSV va en falla abierta dentro de vulnStep.
    onError: 'deny',
    async run(event, ctx) {
      if (!event.command) return [];
      const refs = dedupe(options.parsers.flatMap((p) => p.parse(event.command ?? '') ?? []));
      const targets = refs.filter((r) => ecosystems.has(r.ecosystem));
      const results = await Promise.all(
        targets.map(async (ref) => {
          // Con versión exacta, OSV no necesita esperar al registro: en serie los dos tiempos se
          // suman y agotan el presupuesto. `vulnStep` nunca rechaza.
          const exact = ref.version && EXACT_VERSION.test(ref.version) ? ref.version : undefined;
          const early = exact ? vulnStep(ref, exact, ctx) : undefined;
          const info = await lookup(ref, ctx);
          const findings = evaluate(ref, info, ctx, now());
          const resolved = info.exists ? resolveVersion(info, ref.version) : undefined;
          if (resolved) {
            const pending = early && resolved.version === exact ? early : undefined;
            findings.push(...(await (pending ?? vulnStep(ref, resolved.version, ctx))));
          }
          return findings;
        }),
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

/** Un solo hallazgo por paquete con la severidad más alta y la versión que corrige todo. */
function vulnFindings(ref: PackageRef, version: string, advisories: Advisory[]): Finding[] {
  if (advisories.length === 0) return [];
  const severity = advisories
    .map((a) => a.severity)
    .reduce((a, b) => (SEVERITY_ORDER.indexOf(b) > SEVERITY_ORDER.indexOf(a) ? b : a));
  const ids = advisories.map((a) => a.aliases.find((x) => x.startsWith('CVE-')) ?? a.id);
  const fixes = advisories.map((a) => a.fixedIn);
  const fixAll = fixes.every((f) => f !== undefined)
    ? fixes.sort(compareVersions).at(-1)
    : undefined;
  return [
    {
      ruleId: 'pkg/vulnerable',
      severity,
      cwe: CWE_VULNERABLE,
      subject: ref.name,
      message: `${ref.name}@${version} tiene ${advisories.length} vulnerabilidad(es) conocida(s): ${ids.slice(0, 3).join(', ')}${ids.length > 3 ? '…' : ''}.`,
      fix: fixAll
        ? `Instala ${ref.name}@${fixAll}, que las corrige.`
        : 'No hay versión corregida para todas; evalúa una alternativa.',
    },
  ];
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`sin respuesta en ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function dedupe(refs: PackageRef[]): PackageRef[] {
  const seen = new Map<string, PackageRef>();
  for (const r of refs) seen.set(`${r.ecosystem}:${r.name}@${r.version ?? ''}`, r);
  return [...seen.values()];
}
