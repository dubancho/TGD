import { ADAPTERS } from '@vigia/adapters';
import {
  type Adapter,
  type AdapterOutput,
  type AdvisorySource,
  type Cache,
  type Check,
  EVENT_KINDS,
  type EventKind,
  type Ide,
  type LogEntry,
  type Pack,
  type PackageRegistry,
  type RulesPack,
  type VigiaConfig,
} from '@vigia/contracts';
import {
  Engine,
  FileCache,
  JsonlLog,
  NpmRegistry,
  OsvClient,
  PyPiRegistry,
  packageCheck,
  pathsCheck,
  phaseCheck,
  RegistryByEcosystem,
  rulesPackCheck,
  toLogEntry,
  typosquatCheck,
} from '@vigia/core';
import { commandsCheck, pack as jsPack, secretsCheck } from '@vigia/pack-js';
import { pack as pythonPack } from '@vigia/pack-python';
import { loadConfig } from '../config.js';
import { loadRules } from '../rules.js';

/** MVP packs. `config.packs` picks among them; empty = all. */
export const PACKS: readonly Pack[] = [jsPack, pythonPack];

/**
 * Language-independent checks: they run even if `config.packs` doesn't include js. Without this, a
 * Python-only project had no `curl | sh` or secrets check.
 */
export const UNIVERSAL_CHECKS: readonly Check[] = [commandsCheck, secretsCheck];

/** Injectable pieces: tests use fake registries and adapters. */
export interface HookDeps {
  adapters?: Partial<Record<Ide, Adapter>>;
  /** Must serve npm and PyPI. */
  registry?: PackageRegistry;
  advisories?: AdvisorySource;
  cache?: (projectRoot: string) => Cache;
  log?: (projectRoot: string) => { append(entry: LogEntry): Promise<void> };
  packs?: readonly Pack[];
  /** Rules packs (`@vigia-tgd/rules`). Undefined = load the bundled and the project ones. */
  rules?: readonly RulesPack[];
}

const allow = (stderr: string): AdapterOutput => ({ stdout: '', stderr, exitCode: 0 });

/**
 * `vigia hook <ide> <event>` (F36): what the IDE runs on every hook. Payload on stdin →
 * adapter → engine (with the project configuration) → log → adapter response.
 *
 * If something fails before the engine (unknown IDE or event, invalid JSON) it lets the action through
 * with a warning on stderr: a Vigía install error must not leave the user unable to work.
 * Verification failures inside the engine follow each check's `onError`.
 */
export async function hook(
  ide: string,
  kind: string,
  stdin: string,
  cwd: string,
  deps: HookDeps = {},
): Promise<AdapterOutput> {
  const adapter = (deps.adapters ?? ADAPTERS)[ide as Ide];
  if (!adapter)
    return allow(`vigia hook: no adapter for "${ide}"; the action goes through unchecked.\n`);
  if (!EVENT_KINDS.includes(kind as EventKind))
    return allow(`vigia hook: unknown event "${kind}" (${EVENT_KINDS.join(', ')}).\n`);

  let raw: unknown;
  try {
    // PowerShell may prepend a BOM, which JSON.parse rejects and would leave the action unchecked.
    raw = JSON.parse(stdin.replace(/^\uFEFF/, ''));
  } catch {
    return allow(
      "vigia hook: the IDE didn't send valid JSON; the action goes through unchecked.\n",
    );
  }
  let event: ReturnType<Adapter['parse']>;
  try {
    event = adapter.parse(kind as EventKind, raw, cwd);
  } catch (e) {
    return allow(`vigia hook: unrecognized ${ide} payload (${message(e)}).\n`);
  }

  const root = event.cwd || cwd;
  const { config, warning } = await loadConfig(root);
  const rules = deps.rules ?? (await loadRules(root)).packs;
  const engine = new Engine(buildChecks(config, { ...deps, rules }));
  const cache = deps.cache?.(root) ?? new FileCache(root);
  const decision = await engine.evaluate(event, { config, cache });

  const log = deps.log?.(root) ?? new JsonlLog(root);
  // The log can't bring down the decision: if the disk fails, the IDE still gets an answer.
  await log.append(toLogEntry(event, decision)).catch(() => undefined);

  const out = adapter.render(decision, event);
  return warning ? { ...out, stderr: `vigia: ${warning}\n${out.stderr}` } : out;
}

/**
 * Engine checks: packages (npm and PyPI), typosquat, protected paths, phase and those of the
 * active packs (`config.packs`; empty = all). Code checks scoped by `fileExtensions` run from every
 * pack: the agent may write a `.py` in a JS project, and `vigia check` already catches it on commit.
 */
export function buildChecks(config: VigiaConfig, deps: HookDeps = {}): Check[] {
  const all = deps.packs ?? PACKS;
  const packs = config.packs.length > 0 ? all.filter((p) => config.packs.includes(p.id)) : all;
  // Install parsers are always all included: the agent may run `pip install` in a
  // JS project, and that made-up package must be checked too.
  const parsers = all.flatMap((p) => p.installParsers);
  // URLs can be changed through the environment for the battery (F13) or an internal registry mirror.
  const env = process.env;
  const url = (value: string | undefined) => (value ? { baseUrl: value } : {});
  const registry =
    deps.registry ??
    new RegistryByEcosystem({
      npm: new NpmRegistry(url(env.VIGIA_NPM_REGISTRY_URL)),
      pypi: new PyPiRegistry(url(env.VIGIA_PYPI_URL)),
    });
  const advisories = deps.advisories ?? new OsvClient(url(env.VIGIA_OSV_URL));
  const fromPacks = packs.flatMap((p) => p.checks);
  // The engine skips them on other files, so in a project without that language they cost nothing.
  const byFile = all
    .flatMap((p) => p.checks)
    .filter((c) => c.fileExtensions && !fromPacks.some((f) => f.id === c.id));
  const universal = UNIVERSAL_CHECKS.filter((u) => !fromPacks.some((c) => c.id === u.id));
  return [
    packageCheck({ registry, advisories, parsers, ecosystems: ['npm', 'pypi'] }),
    typosquatCheck({ parsers }),
    pathsCheck,
    phaseCheck,
    ...universal,
    ...fromPacks,
    ...byFile,
    // Threat-intelligence rules (`vigia update`): they only add findings.
    ...(deps.rules ?? []).map((pack, n) => ({
      ...rulesPackCheck(pack, parsers),
      id: n === 0 ? 'intel' : `intel-${n}`,
    })),
  ];
}

export async function readStdin(stream: NodeJS.ReadableStream = process.stdin): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
