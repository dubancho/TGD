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
  toLogEntry,
  typosquatCheck,
} from '@vigia/core';
import { commandsCheck, pack as jsPack, secretsCheck } from '@vigia/pack-js';
import { pack as pythonPack } from '@vigia/pack-python';
import { loadConfig } from '../config.js';

/** Packs del MVP. `config.packs` elige entre ellos; vacío = todos. */
export const PACKS: readonly Pack[] = [jsPack, pythonPack];

/**
 * Checks que no dependen del lenguaje: van aunque `config.packs` no incluya js. Sin esto, un
 * proyecto solo Python quedaba sin la revisión de `curl | sh` ni de secretos.
 */
export const UNIVERSAL_CHECKS: readonly Check[] = [commandsCheck, secretsCheck];

/** Piezas inyectables: las pruebas usan registros y adaptadores falsos. */
export interface HookDeps {
  adapters?: Partial<Record<Ide, Adapter>>;
  /** Debe atender npm y PyPI. */
  registry?: PackageRegistry;
  advisories?: AdvisorySource;
  cache?: (projectRoot: string) => Cache;
  log?: (projectRoot: string) => { append(entry: LogEntry): Promise<void> };
  packs?: readonly Pack[];
}

const allow = (stderr: string): AdapterOutput => ({ stdout: '', stderr, exitCode: 0 });

/**
 * `vigia hook <ide> <evento>` (F36): lo que ejecuta el IDE en cada hook. Payload por stdin →
 * adaptador → motor (con la configuración del proyecto) → log → respuesta del adaptador.
 *
 * Si algo falla antes del motor (IDE o evento desconocido, JSON inválido) deja pasar con un
 * aviso en stderr: un error de instalación de Vigía no debe dejar al usuario sin poder trabajar.
 * Las fallas de verificación dentro del motor siguen el `onError` de cada check.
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
    return allow(`vigia hook: no hay adaptador para "${ide}"; la acción pasa sin revisar.\n`);
  if (!EVENT_KINDS.includes(kind as EventKind))
    return allow(`vigia hook: evento desconocido "${kind}" (${EVENT_KINDS.join(', ')}).\n`);

  let raw: unknown;
  try {
    // PowerShell puede anteponer un BOM, que JSON.parse rechaza y dejaría la acción sin revisar.
    raw = JSON.parse(stdin.replace(/^\uFEFF/, ''));
  } catch {
    return allow('vigia hook: el IDE no mandó un JSON válido; la acción pasa sin revisar.\n');
  }
  let event: ReturnType<Adapter['parse']>;
  try {
    event = adapter.parse(kind as EventKind, raw, cwd);
  } catch (e) {
    return allow(`vigia hook: payload de ${ide} no reconocido (${message(e)}).\n`);
  }

  const root = event.cwd || cwd;
  const { config, warning } = await loadConfig(root);
  const engine = new Engine(buildChecks(config, deps));
  const cache = deps.cache?.(root) ?? new FileCache(root);
  const decision = await engine.evaluate(event, { config, cache });

  const log = deps.log?.(root) ?? new JsonlLog(root);
  // El log no puede tumbar la decisión: si el disco falla, igual se responde al IDE.
  await log.append(toLogEntry(event, decision)).catch(() => undefined);

  const out = adapter.render(decision, event);
  return warning ? { ...out, stderr: `vigia: ${warning}\n${out.stderr}` } : out;
}

/**
 * Checks del motor: paquetes (npm y PyPI), typosquat, rutas protegidas, fase y los de los packs
 * activos (`config.packs`; vacío = todos).
 */
export function buildChecks(config: VigiaConfig, deps: HookDeps = {}): Check[] {
  const all = deps.packs ?? PACKS;
  const packs = config.packs.length > 0 ? all.filter((p) => config.packs.includes(p.id)) : all;
  // Los parsers de instalación van siempre todos: el agente puede correr `pip install` en un
  // proyecto JS, y ese paquete inventado también se tiene que revisar.
  const parsers = all.flatMap((p) => p.installParsers);
  // Las URL se pueden cambiar por entorno para la batería (F13) o un espejo interno del registro.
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
  const universal = UNIVERSAL_CHECKS.filter((u) => !fromPacks.some((c) => c.id === u.id));
  return [
    packageCheck({ registry, advisories, parsers, ecosystems: ['npm', 'pypi'] }),
    typosquatCheck({ parsers }),
    pathsCheck,
    phaseCheck,
    ...universal,
    ...fromPacks,
  ];
}

export async function readStdin(stream: NodeJS.ReadableStream = process.stdin): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
