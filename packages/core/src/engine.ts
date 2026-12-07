import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type {
  Check,
  Context,
  Decision,
  Finding,
  HookEvent,
  SuppressedFinding,
  VigiaConfig,
} from '@vigia/contracts';
import { decide } from './decide.js';

export interface EngineOptions {
  /** Reloj inyectable para medir latencia en pruebas. */
  now?: () => number;
  /** Lee el archivo editado en `post-edit` cuando el IDE no manda el contenido. */
  readFile?: (absolutePath: string, cwd: string) => Promise<string>;
  /** Tope del lector por defecto: un archivo más grande se evalúa sin contenido. */
  maxFileBytes?: number;
}

/** 1 MB: más que cualquier archivo de código que escriba un agente, y lejos del presupuesto. */
export const MAX_EDITED_FILE_BYTES = 1_000_000;

const TIMED_OUT = Symbol('timeout');

/**
 * Motor de Vigía: registra checks, corre los que aplican a cada evento en paralelo
 * dentro del presupuesto de tiempo y devuelve una única decisión.
 */
export class Engine {
  readonly #checks = new Map<string, Check>();
  readonly #now: () => number;
  readonly #readFile: (absolutePath: string, cwd: string) => Promise<string>;
  readonly #maxFileBytes: number;

  constructor(checks: readonly Check[] = [], options: EngineOptions = {}) {
    this.#now = options.now ?? (() => performance.now());
    this.#maxFileBytes = options.maxFileBytes ?? MAX_EDITED_FILE_BYTES;
    this.#readFile =
      options.readFile ??
      (async (path, cwd) => {
        // Un enlace simbólico dentro del proyecto puede apuntar fuera (~/.ssh, /etc): se compara
        // la ruta real, no la escrita.
        const [root, real] = await Promise.all([realpath(cwd), realpath(path)]);
        if (isOutside(root, real)) throw new Error('el archivo apunta fuera del proyecto');
        if ((await stat(real)).size > this.#maxFileBytes)
          throw new Error('archivo demasiado grande');
        return readFile(real, 'utf8');
      });
    for (const check of checks) this.register(check);
  }

  register(check: Check): this {
    if (this.#checks.has(check.id)) throw new Error(`Check duplicado: ${check.id}`);
    this.#checks.set(check.id, check);
    return this;
  }

  get checkIds(): string[] {
    return [...this.#checks.keys()];
  }

  async evaluate(event: HookEvent, ctx: Context): Promise<Decision> {
    const start = this.#now();
    const applicable = [...this.#checks.values()].filter(
      (c) =>
        c.appliesTo.includes(event.kind) &&
        !isDisabled(c.id, ctx.config) &&
        matchesExtension(c, event.filePath),
    );

    const input = applicable.length > 0 ? await this.#withContent(event) : event;
    const results = await Promise.all(
      applicable.map((c) => runWithBudget(c, input, ctx, ctx.config.timeoutMs)),
    );

    const enabled = results.flat().filter((f) => !isDisabled(f.ruleId, ctx.config));
    const { kept, suppressed } = applyExceptions(enabled, ctx.config);
    return decide(kept, Math.round(this.#now() - start), suppressed);
  }

  /**
   * En `post-edit` el archivo ya está guardado: si el IDE solo manda la ruta (o el diff), se lee
   * del disco. Solo dentro de `cwd`; si no se puede leer, los checks reciben el evento tal cual.
   */
  async #withContent(event: HookEvent): Promise<HookEvent> {
    if (event.kind !== 'post-edit' || event.content !== undefined || !event.filePath) return event;
    const path = resolve(event.cwd, event.filePath);
    if (isOutside(event.cwd, path)) return event;
    try {
      return { ...event, content: await this.#readFile(path, event.cwd) };
    } catch {
      return event;
    }
  }
}

function isOutside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../') || isAbsolute(rel);
}

/** Sin `fileExtensions` o sin archivo en el evento, el check aplica. */
function matchesExtension(check: Check, filePath: string | undefined): boolean {
  if (!check.fileExtensions || !filePath) return true;
  const file = filePath.toLowerCase();
  return check.fileExtensions.some((ext) => file.endsWith(ext));
}

/**
 * Un check que falla o se pasa del presupuesto aplica su `onError`:
 * - `allow` (por defecto): no bloquea; deja un hallazgo `low` para el log.
 * - `deny` (falla cerrada): bloquea con `engine/unverified`, porque no se pudo verificar.
 */
async function runWithBudget(
  check: Check,
  event: HookEvent,
  ctx: Context,
  timeoutMs: number,
): Promise<Finding[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
  });
  try {
    const result = await Promise.race([check.run(event, ctx), timeout]);
    if (result === TIMED_OUT) {
      return [failure(check, ctx.config, 'engine/timeout', `superó ${timeoutMs} ms`)];
    }
    return result;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [failure(check, ctx.config, 'engine/check-error', `falló: ${reason}`)];
  } finally {
    clearTimeout(timer);
  }
}

function failure(check: Check, config: VigiaConfig, ruleId: string, reason: string): Finding {
  const mode = config.onError?.[check.id] ?? check.onError ?? 'allow';
  if (mode === 'allow') return { ruleId, severity: 'low', message: `${check.id} ${reason}` };
  return {
    ruleId: 'engine/unverified',
    severity: 'high',
    message: `Vigía no pudo verificar esta acción (${check.id} ${reason}) y la política es bloquear ante la duda.`,
    fix: 'Reintenta en unos segundos. Si persiste, revisa la conexión al registro y no busques otra vía para instalar.',
  };
}

/** Acepta el id exacto o un prefijo con comodín: `js/*` desactiva todas las reglas del pack js. */
function isDisabled(id: string, config: VigiaConfig): boolean {
  return config.rules.disabled.some((rule) =>
    rule.endsWith('/*') ? id.startsWith(rule.slice(0, -1)) : id === rule,
  );
}

function applyExceptions(
  findings: Finding[],
  config: VigiaConfig,
): { kept: Finding[]; suppressed: SuppressedFinding[] } {
  const allow = new Map(config.packages.allow.map((a) => [a.name, a.reason]));
  const kept: Finding[] = [];
  const suppressed: SuppressedFinding[] = [];
  for (const f of findings) {
    const reason = f.subject === undefined ? undefined : allow.get(f.subject);
    if (reason === undefined) kept.push(f);
    else suppressed.push({ ...f, reason });
  }
  return { kept, suppressed };
}
