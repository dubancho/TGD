import type { Check, Ecosystem, Finding, InstallParser } from '@vigia/contracts';
import { POPULAR_NPM } from '../data/popular-npm.js';

export interface TyposquatOptions {
  parsers: readonly InstallParser[];
  /** Lista de referencia por ecosistema. Por defecto, la de npm empaquetada. */
  popular?: Partial<Record<Ecosystem, readonly string[]>>;
}

export interface TyposquatMatch {
  target: string;
  distance: number;
}

/**
 * Busca el paquete popular al que más se parece `name`, si no es él mismo.
 * Distancia máxima según largo: ≤4 → ninguna, 5–7 → 1, ≥8 → 2 (con la misma inicial). También detecta
 * cambios solo de separadores (`lodash.es` contra `lodash-es`) y scopes falsos (`@types-node`).
 */
export class TyposquatIndex {
  readonly #names: ReadonlySet<string>;
  readonly #byStem = new Map<string, string>();
  readonly #byLength = new Map<number, string[]>();

  constructor(popular: readonly string[]) {
    this.#names = new Set(popular);
    for (const name of popular) {
      const stem = normalize(name);
      if (!this.#byStem.has(stem)) this.#byStem.set(stem, name);
      const bucket = this.#byLength.get(name.length) ?? [];
      bucket.push(name);
      this.#byLength.set(name.length, bucket);
    }
  }

  match(name: string): TyposquatMatch | undefined {
    if (this.#names.has(name)) return undefined;

    const sameStem = this.#byStem.get(normalize(name));
    if (sameStem) return { target: sameStem, distance: 0 };

    const max = maxDistance(name);
    if (max === 0) return undefined;
    const scope = scopeOf(name);
    let best: TyposquatMatch | undefined;
    for (let len = name.length - max; len <= name.length + max; len++) {
      for (const candidate of this.#byLength.get(len) ?? []) {
        if (maxDistance(candidate) === 0) continue;
        // Dentro de un mismo scope solo publica su dueño: `@aws-sdk/client-ses` y `client-sts` son legítimos.
        if (scope && scopeOf(candidate) === scope) continue;
        const d = osaDistance(name, candidate, max);
        // Ante empate gana el primero de la lista, que es el más popular.
        // A 2 letras solo cuenta si conserva la inicial: evita `pug-parser` → `svg-parser`.
        if (d === 2 && name[0] !== candidate[0]) continue;
        if (d <= max && (!best || d < best.distance)) best = { target: candidate, distance: d };
      }
    }
    return best;
  }
}

/**
 * Typosquat (F07): bloquea nombres a 1 o 2 letras de un paquete popular y sugiere el correcto.
 * Corre junto a `pkg` en `pre-shell`, sin red.
 */
export function typosquatCheck(options: TyposquatOptions): Check {
  const lists = { npm: POPULAR_NPM, ...options.popular };
  const indexes = new Map<Ecosystem, TyposquatIndex>();
  const indexFor = (eco: Ecosystem) => {
    const list = lists[eco];
    if (!list) return undefined;
    let index = indexes.get(eco);
    if (!index) {
      index = new TyposquatIndex(list);
      indexes.set(eco, index);
    }
    return index;
  };

  return {
    id: 'typosquat',
    appliesTo: ['pre-shell'],
    async run(event) {
      if (!event.command) return [];
      const findings: Finding[] = [];
      for (const ref of options.parsers.flatMap((p) => p.parse(event.command ?? '') ?? [])) {
        const hit = indexFor(ref.ecosystem)?.match(ref.name);
        if (!hit) continue;
        findings.push({
          ruleId: 'typosquat/near-popular',
          severity: 'high',
          cwe: 'CWE-1357',
          subject: ref.name,
          message: `"${ref.name}" se parece a "${hit.target}", un paquete muy usado. Puede ser un error de tipeo o un paquete malicioso.`,
          fix: `Si querías ${hit.target}, instala ${hit.target}${ref.version ? `@${ref.version}` : ''}.`,
        });
      }
      return findings;
    },
  };
}

function scopeOf(name: string): string | undefined {
  return /^(@[^/]+)\//.exec(name)?.[1];
}

function maxDistance(name: string): number {
  const len = name.replace(/^@[^/]+\//, '').length;
  if (len <= 4) return 0;
  return len >= 8 ? 2 : 1;
}

/** Quita separadores y une scope con nombre: `@types/node`, `types-node` y `typesnode` coinciden. */
function normalize(name: string): string {
  return name.replace(/[@/._-]/g, '');
}

/** Distancia de Damerau-Levenshtein restringida (OSA), con corte temprano al superar `max`. */
export function osaDistance(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    const row = new Array<number>(b.length + 1).fill(0);
    row[0] = i;
    rows.push(row);
  }
  const at = (i: number, j: number) => rows[i]?.[j] ?? 0;
  for (let j = 0; j <= b.length; j++) (rows[0] as number[])[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Number.POSITIVE_INFINITY;
    const row = rows[i] as number[];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, at(i - 2, j - 2) + 1);
      row[j] = v;
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
  }
  return at(a.length, b.length);
}
