import type { AdvisorySource, Ecosystem, PackageRegistry } from '@vigia/contracts';
import type { Fetch } from '@vigia/core';

export interface DemoManifest {
  /** Made-up names from the demo script: they must not exist in their registry. */
  missing: { ecosystem: Ecosystem; name: string }[];
  /** Versions that OSV must keep flagging as vulnerable. */
  vulnerable: { ecosystem: Ecosystem; name: string; version: string }[];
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

/** Checks every entry of the script. A network error counts as a failure, not a success. */
export async function verifyDemo(
  manifest: DemoManifest,
  deps: VerifyDeps,
): Promise<VerifyResult[]> {
  const missing = manifest.missing.map((p) => checkMissing(p.ecosystem, p.name, deps));
  const vulnerable = manifest.vulnerable.map((p) =>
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
    const detail = exists
      ? 'ALREADY EXISTS: change the name in the script'
      : 'does not exist (404)';
    return { kind: 'inexistente', target, ok: !exists, detail };
  } catch (e) {
    const detail = `could not verify: ${message(e)}`;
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
      ? `OSV flags it: ${advisories.map((a) => a.id).join(', ')}`
      : 'OSV NO LONGER flags it as vulnerable: pick another version';
    return { kind: 'vulnerable', target, ok, detail };
  } catch (e) {
    const detail = `could not verify: ${message(e)}`;
    return { kind: 'vulnerable', target, ok: false, detail };
  }
}

async function existsOnPypi(name: string, fetch: Fetch): Promise<boolean> {
  const res = await fetch(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`PyPI answered ${res.status} for ${name}`);
  return true;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function formatReport(results: VerifyResult[], date: string): string {
  const lines = results.map((r) => `${r.ok ? '✔' : '✘'} [${r.kind}] ${r.target}: ${r.detail}`);
  const failed = results.filter((r) => !r.ok).length;
  const summary = failed === 0 ? `Script verified on ${date}.` : `${failed} problem(s) on ${date}.`;
  lines.push('', summary);
  return lines.join('\n');
}
