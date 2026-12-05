import type { AdvisorySource, Ecosystem, PackageRegistry } from '@vigia/contracts';
import type { Fetch } from '@vigia/core';

export interface DemoManifest {
  /** Nombres inventados del guion: no deben existir en su registro. */
  inexistentes: { ecosystem: Ecosystem; name: string }[];
  /** Versiones que OSV debe seguir marcando como vulnerables. */
  vulnerables: { ecosystem: Ecosystem; name: string; version: string }[];
}

export interface VerifyResult {
  kind: 'inexistente' | 'vulnerable';
  target: string;
  ok: boolean;
  detail: string;
}

export interface VerifyDeps {
  registry: PackageRegistry;
  osv: AdvisorySource;
  fetch: Fetch;
}

/** Comprueba cada entrada del guion. Un error de red cuenta como fallo, no como éxito. */
export async function verifyDemo(
  manifest: DemoManifest,
  deps: VerifyDeps,
): Promise<VerifyResult[]> {
  const missing = manifest.inexistentes.map((p) => checkMissing(p.ecosystem, p.name, deps));
  const vulnerable = manifest.vulnerables.map((p) =>
    checkVulnerable(p.ecosystem, p.name, p.version, deps.osv),
  );
  return Promise.all([...missing, ...vulnerable]);
}

async function checkMissing(
  ecosystem: Ecosystem,
  name: string,
  deps: VerifyDeps,
): Promise<VerifyResult> {
  const target = `${ecosystem}:${name}`;
  try {
    const exists =
      ecosystem === 'npm'
        ? (await deps.registry.lookup('npm', name)).exists
        : await existsOnPypi(name, deps.fetch);
    const detail = exists ? 'YA EXISTE: cambiar el nombre en el guion' : 'no existe (404)';
    return { kind: 'inexistente', target, ok: !exists, detail };
  } catch (e) {
    const detail = `no se pudo verificar: ${message(e)}`;
    return { kind: 'inexistente', target, ok: false, detail };
  }
}

async function checkVulnerable(
  ecosystem: Ecosystem,
  name: string,
  version: string,
  osv: AdvisorySource,
): Promise<VerifyResult> {
  const target = `${ecosystem}:${name}@${version}`;
  try {
    const advisories = await osv.query(ecosystem, name, version);
    const ok = advisories.length > 0;
    const detail = ok
      ? `OSV la marca: ${advisories.map((a) => a.id).join(', ')}`
      : 'OSV ya NO la marca como vulnerable: elegir otra versión';
    return { kind: 'vulnerable', target, ok, detail };
  } catch (e) {
    const detail = `no se pudo verificar: ${message(e)}`;
    return { kind: 'vulnerable', target, ok: false, detail };
  }
}

async function existsOnPypi(name: string, fetch: Fetch): Promise<boolean> {
  const res = await fetch(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`PyPI respondió ${res.status} para ${name}`);
  return true;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function formatReport(results: VerifyResult[], date: string): string {
  const lines = results.map((r) => `${r.ok ? '✔' : '✘'} [${r.kind}] ${r.target}: ${r.detail}`);
  const failed = results.filter((r) => !r.ok).length;
  const summary =
    failed === 0 ? `Guion verificado el ${date}.` : `${failed} problema(s) el ${date}.`;
  lines.push('', summary);
  return lines.join('\n');
}
