import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fetch, readTarFile, update } from '../src/commands/update.js';
import { loadRules, PROJECT_RULES_FILE } from '../src/rules.js';

const REGISTRY = 'https://registry.test';
const TARBALL = `${REGISTRY}/@vigia-tgd/rules/-/rules-9.0.0.tgz`;

/** Minimal ustar archive, as npm pack writes it. */
function tar(files: Record<string, string>): Buffer {
  const blocks: Buffer[] = [];
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text);
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write('0000644\0', 100);
    header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
    header.write('0', 156);
    header.write('ustar\0', 257);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

const newPack = {
  schema: 1,
  version: '9.0.0',
  cutDate: '2099-01-01',
  commands: [
    { id: 'intel/new-trick', pattern: 'new-trick', severity: 'high', message: 'New trick.' },
  ],
  code: [],
  packages: [],
};

function registry(pack: unknown, overrides: { integrity?: string; tarball?: string } = {}): Fetch {
  const tgz = gzipSync(
    tar({ 'package/package.json': '{}', 'package/rules.json': JSON.stringify(pack) }),
  );
  const integrity = `sha512-${createHash('sha512').update(tgz).digest('base64')}`;
  return async (url) => {
    if (url.endsWith('/latest'))
      return Response.json({
        version: '9.0.0',
        dist: {
          tarball: overrides.tarball ?? TARBALL,
          integrity: overrides.integrity ?? integrity,
        },
      });
    if (url === TARBALL) return new Response(tgz);
    return new Response('not found', { status: 404 });
  };
}

let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'vigia-update-'));
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('vigia update', () => {
  it('writes a verified, newer pack and the hook picks it up', async () => {
    const result = await update({ cwd, registryUrl: REGISTRY, fetch: registry(newPack) });
    expect(result.status).toBe('updated');
    const saved = JSON.parse(await readFile(join(cwd, PROJECT_RULES_FILE), 'utf8'));
    expect(saved.version).toBe('9.0.0');
    const rules = await loadRules(cwd);
    expect(rules.latest?.version).toBe('9.0.0');
    // The bundled pack still applies next to the downloaded one.
    expect(rules.packs.length).toBe(2);
  });

  it('keeps the current rules without network', async () => {
    const offline: Fetch = async () => {
      throw new TypeError('fetch failed');
    };
    const result = await update({ cwd, registryUrl: REGISTRY, fetch: offline });
    expect(result.status).toBe('failed');
    expect(result.message).toMatch(/Couldn't update the rules: no answer .*Keeping rules/);
  });

  it.each([
    ['a tampered tarball', registry(newPack, { integrity: 'sha512-AAAA' }), /integrity/],
    [
      'a tarball on another host',
      registry(newPack, { tarball: 'https://evil.test/x.tgz' }),
      /not on the registry/,
    ],
    ['an invalid pack', registry({ ...newPack, commands: [{ id: 'path/x' }] }), /invalid/],
    ['a newer schema', registry({ ...newPack, schema: 99 }), /newer Vigía/],
  ])('refuses %s and writes nothing', async (_why, fetch, message) => {
    const result = await update({ cwd, registryUrl: REGISTRY, fetch });
    expect(result.status).toBe('failed');
    expect(result.message).toMatch(message);
    await expect(readFile(join(cwd, PROJECT_RULES_FILE), 'utf8')).rejects.toThrow();
  });
});

describe('loadRules', () => {
  it('skips a broken project pack and keeps the bundled one', async () => {
    await mkdir(join(cwd, '.vigia/rules'), { recursive: true });
    await writeFile(join(cwd, PROJECT_RULES_FILE), '{ "schema": 1, "version": "x" }');
    const rules = await loadRules(cwd);
    expect(rules.packs.length).toBe(1);
    expect(rules.warning).toMatch(/was skipped/);
  });

  it('a project pack with a later date but no rules does not remove the bundled ones', async () => {
    await mkdir(join(cwd, '.vigia/rules'), { recursive: true });
    await writeFile(
      join(cwd, PROJECT_RULES_FILE),
      JSON.stringify({ ...newPack, commands: [], cutDate: '2999-01-01' }),
    );
    const rules = await loadRules(cwd);
    expect(rules.packs.map((p) => p.commands.length).some((n) => n > 0)).toBe(true);
  });
});

describe('readTarFile', () => {
  it('reads one file and ignores the rest', () => {
    const archive = tar({ 'package/a.txt': 'a', 'package/rules.json': '{"ok":1}' });
    expect(readTarFile(archive, 'package/rules.json')).toBe('{"ok":1}');
    expect(readTarFile(archive, 'package/missing')).toBeUndefined();
  });
});
