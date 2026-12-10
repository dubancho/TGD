import { createHash } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { RULES_PACK_SCHEMA, type RulesPack } from '@vigia/contracts';
import { parseRulesPack } from '@vigia/core';
import { RULES_PACKAGE } from '@vigia/rules';
import { loadRules, PROJECT_RULES_FILE } from '../rules.js';

export type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

export interface UpdateOptions {
  cwd: string;
  /** npm registry; `VIGIA_NPM_REGISTRY_URL` or the public one. */
  registryUrl?: string;
  fetch?: Fetch;
  timeoutMs?: number;
}

export interface UpdateResult {
  /** `updated`: a newer pack was written. `current`: nothing newer. `failed`: kept what was there. */
  status: 'updated' | 'current' | 'failed';
  message: string;
  pack?: RulesPack;
}

const DEFAULT_REGISTRY = 'https://registry.npmjs.org';
const MAX_TARBALL_BYTES = 2_000_000;

/**
 * `vigia update`: downloads the latest `@vigia-tgd/rules` from the npm registry into
 * `.vigia/rules/rules.json`. The tarball must come from the same registry and match the `integrity`
 * hash the registry publishes, and the pack must pass validation. Any failure (no network, bad
 * hash, invalid pack, a schema this Vigía can't read) keeps the current rules and says why.
 */
export async function update(options: UpdateOptions): Promise<UpdateResult> {
  const registry = (options.registryUrl ?? DEFAULT_REGISTRY).replace(/\/+$/, '');
  const doFetch = options.fetch ?? (fetch as Fetch);
  const timeout = options.timeoutMs ?? 15_000;
  const current = await loadRules(options.cwd);
  const keep = current.latest
    ? `Keeping rules ${current.latest.version} from ${current.latest.cutDate}.`
    : 'No rules pack is in use.';
  const fail = (why: string): UpdateResult => ({
    status: 'failed',
    message: `Couldn't update the rules: ${why}. ${keep}`,
  });

  let manifest: { version?: unknown; dist?: { tarball?: unknown; integrity?: unknown } };
  try {
    const res = await get(
      doFetch,
      `${registry}/${RULES_PACKAGE.replaceAll('/', '%2F')}/latest`,
      timeout,
    );
    if (!res.ok) return fail(`the registry answered ${res.status}`);
    manifest = (await res.json()) as typeof manifest;
  } catch (e) {
    return fail(`no answer from ${registry} (${reason(e)})`);
  }

  const tarball = manifest.dist?.tarball;
  const integrity = manifest.dist?.integrity;
  if (typeof tarball !== 'string' || !sameOrigin(tarball, registry))
    return fail('the tarball is not on the registry');
  if (typeof integrity !== 'string' || !integrity.startsWith('sha512-'))
    return fail('the registry gave no sha512 integrity');

  let bytes: Buffer;
  try {
    const res = await get(doFetch, tarball, timeout);
    if (!res.ok) return fail(`the tarball download answered ${res.status}`);
    bytes = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    return fail(`the tarball download failed (${reason(e)})`);
  }
  if (bytes.length > MAX_TARBALL_BYTES) return fail('the tarball is too large');
  const digest = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  if (digest !== integrity) return fail("the tarball doesn't match its integrity hash");

  let value: unknown;
  try {
    const text = readTarFile(
      gunzipSync(bytes, { maxOutputLength: 10 * MAX_TARBALL_BYTES }),
      'package/rules.json',
    );
    if (text === undefined) return fail('the package has no rules.json');
    value = JSON.parse(text);
  } catch (e) {
    return fail(`the package can't be read (${reason(e)})`);
  }
  const { pack, errors } = parseRulesPack(value);
  if (!pack) {
    const newer = errors.some((e) => e.includes('needs a newer Vigía'));
    return fail(
      newer
        ? `the latest rules need a newer Vigía (schema > ${RULES_PACK_SCHEMA}); run npm install --save-dev @vigia-tgd/cli@latest`
        : `the pack is invalid (${errors.slice(0, 3).join('; ')})`,
    );
  }

  const latest = current.latest;
  if (latest && latest.version === pack.version && latest.cutDate === pack.cutDate)
    return {
      status: 'current',
      message: `Rules are up to date: ${pack.version} from ${pack.cutDate}.`,
      pack,
    };

  const target = join(options.cwd, PROJECT_RULES_FILE);
  await mkdir(dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(pack, null, 2)}\n`);
  await rename(tmp, target);
  return {
    status: 'updated',
    message: `Rules updated to ${pack.version} from ${pack.cutDate} (${count(pack)} rules) in ${PROJECT_RULES_FILE}.`,
    pack,
  };
}

async function get(doFetch: Fetch, url: string, timeoutMs: number): Promise<Response> {
  return doFetch(url, { signal: AbortSignal.timeout(timeoutMs) });
}

function sameOrigin(url: string, registry: string): boolean {
  try {
    return new URL(url).origin === new URL(registry).origin;
  } catch {
    return false;
  }
}

/** Reads one regular file from an uncompressed tar (ustar), without writing anything to disk. */
export function readTarFile(tar: Buffer, name: string): string | undefined {
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) return undefined;
    const field = (start: number, length: number) =>
      header
        .subarray(start, start + length)
        .toString('utf8')
        .replace(/\0.*$/s, '');
    const prefix = field(345, 155);
    const entry = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const size = Number.parseInt(field(124, 12).trim() || '0', 8);
    const type = field(156, 1);
    if (Number.isNaN(size) || size < 0) throw new Error('bad tar header');
    const start = offset + 512;
    if ((type === '0' || type === '') && entry === name)
      return tar.subarray(start, start + size).toString('utf8');
    offset = start + Math.ceil(size / 512) * 512;
  }
  return undefined;
}

function count(pack: RulesPack): number {
  return pack.commands.length + pack.code.length + pack.packages.length;
}

function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
