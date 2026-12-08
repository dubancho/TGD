import type { Check, Ecosystem, Finding, InstallParser } from '@vigia/contracts';
import { POPULAR_NPM } from '../data/popular-npm.js';

export interface TyposquatOptions {
  parsers: readonly InstallParser[];
  /** Reference list per ecosystem. By default, the bundled npm list. */
  popular?: Partial<Record<Ecosystem, readonly string[]>>;
}

export interface TyposquatMatch {
  target: string;
  distance: number;
}

/**
 * Finds the popular package `name` most resembles, unless it's the same one.
 * Maximum distance by length: ≤4 → none, 5–7 → 1, ≥8 → 2 (with the same first letter). It also detects
 * separator-only changes (`lodash.es` vs `lodash-es`) and fake scopes (`@types-node`).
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
        // Within a scope only its owner publishes: `@aws-sdk/client-ses` and `client-sts` are legitimate.
        if (scope && scopeOf(candidate) === scope) continue;
        const d = osaDistance(name, candidate, max);
        // On a tie the first in the list wins, which is the most popular.
        // At 2 letters it only counts if the first letter is kept: avoids `pug-parser` → `svg-parser`.
        if (d === 2 && name[0] !== candidate[0]) continue;
        if (d <= max && (!best || d < best.distance)) best = { target: candidate, distance: d };
      }
    }
    return best;
  }
}

/**
 * Typosquat (F07): blocks names 1 or 2 letters away from a popular package and suggests the right one.
 * Runs next to `pkg` on `pre-shell`, without network.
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
          message: `"${ref.name}" looks like "${hit.target}", a widely used package. It may be a typo or a malicious package.`,
          fix: `If you meant ${hit.target}, install ${hit.target}${ref.version ? `@${ref.version}` : ''}.`,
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

/** Removes separators and joins scope and name: `@types/node`, `types-node` and `typesnode` match. */
function normalize(name: string): string {
  return name.replace(/[@/._-]/g, '');
}

/** Restricted Damerau-Levenshtein distance (OSA), with early exit past `max`. */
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
