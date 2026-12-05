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
}

const TIMED_OUT = Symbol('timeout');

/**
 * Motor de Vigía: registra checks, corre los que aplican a cada evento en paralelo
 * dentro del presupuesto de tiempo y devuelve una única decisión.
 */
export class Engine {
  readonly #checks = new Map<string, Check>();
  readonly #now: () => number;

  constructor(checks: readonly Check[] = [], options: EngineOptions = {}) {
    this.#now = options.now ?? (() => performance.now());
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
      (c) => c.appliesTo.includes(event.kind) && !isDisabled(c.id, ctx.config),
    );

    const results = await Promise.all(
      applicable.map((c) => runWithBudget(c, event, ctx, ctx.config.timeoutMs)),
    );

    const enabled = results.flat().filter((f) => !isDisabled(f.ruleId, ctx.config));
    const { kept, suppressed } = applyExceptions(enabled, ctx.config);
    return decide(kept, Math.round(this.#now() - start), suppressed);
  }
}

/**
 * Un check que falla o se pasa del presupuesto no bloquea: deja un hallazgo `low`
 * para que quede en el log y se pueda investigar.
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
      return [engineFinding('engine/timeout', `${check.id} superó ${timeoutMs} ms`)];
    }
    return result;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [engineFinding('engine/check-error', `${check.id} falló: ${reason}`)];
  } finally {
    clearTimeout(timer);
  }
}

function engineFinding(ruleId: string, message: string): Finding {
  return { ruleId, severity: 'low', message };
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
