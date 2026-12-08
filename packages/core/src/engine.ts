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
  /** Injectable clock to measure latency in tests. */
  now?: () => number;
  /** Reads the edited file on `post-edit` when the IDE doesn't send the content. */
  readFile?: (absolutePath: string, cwd: string) => Promise<string>;
  /** Size limit for the default reader: a larger file is evaluated without content. */
  maxFileBytes?: number;
}

/** 1 MB: more than any code file an agent writes, and far from the time budget. */
export const MAX_EDITED_FILE_BYTES = 1_000_000;

const TIMED_OUT = Symbol('timeout');

/**
 * Vigía engine: registers checks, runs the ones that apply to each event in parallel
 * within the time budget and returns a single decision.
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
        // A symbolic link inside the project can point outside (~/.ssh, /etc): compare
        // the real path, not the written one.
        const [root, real] = await Promise.all([realpath(cwd), realpath(path)]);
        if (isOutside(root, real)) throw new Error('the file points outside the project');
        if ((await stat(real)).size > this.#maxFileBytes) throw new Error('file too large');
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
   * On `post-edit` the file is already saved: if the IDE only sends the path (or the diff), it is read
   * from disk. Only inside `cwd`; if it can't be read, the checks get the event as is.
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

/** Without `fileExtensions` or without a file in the event, the check applies. */
function matchesExtension(check: Check, filePath: string | undefined): boolean {
  if (!check.fileExtensions || !filePath) return true;
  const file = filePath.toLowerCase();
  return check.fileExtensions.some((ext) => file.endsWith(ext));
}

/**
 * A check that fails or exceeds the budget applies its `onError`:
 * - `allow` (default): doesn't block; leaves a `low` finding for the log.
 * - `deny` (fail closed): blocks with `engine/unverified`, because it couldn't be verified.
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
      return [failure(check, ctx.config, 'engine/timeout', `exceeded ${timeoutMs} ms`)];
    }
    return result;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return [failure(check, ctx.config, 'engine/check-error', `failed: ${reason}`)];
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
    message: `Vigía couldn't verify this action (${check.id} ${reason}) and the policy is to block when in doubt.`,
    fix: "Retry in a few seconds. If it persists, check the connection to the registry and don't look for another way to install.",
  };
}

/** Accepts the exact id or a wildcard prefix: `js/*` disables every rule of the js pack. */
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
