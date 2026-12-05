import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Cache } from '@vigia/contracts';

export const CACHE_DIR = join('.vigia', 'cache');

/**
 * Caché en disco con TTL, un archivo JSON por clave. Cada hook es un proceso nuevo,
 * así que la caché en memoria no sobrevive entre eventos; esta sí.
 */
export class FileCache implements Cache {
  readonly #dir: string;
  readonly #now: () => number;
  readonly #memo = new Map<string, { value: unknown; expiresAt: number }>();

  constructor(projectRoot: string, now: () => number = Date.now) {
    this.#dir = join(projectRoot, CACHE_DIR);
    this.#now = now;
  }

  async get<T>(key: string): Promise<T | undefined> {
    const hit = this.#memo.get(key) ?? (await this.#read(key));
    if (!hit || hit.expiresAt <= this.#now()) return undefined;
    this.#memo.set(key, hit);
    return hit.value as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    const entry = { value, expiresAt: this.#now() + ttlSeconds * 1000 };
    this.#memo.set(key, entry);
    await mkdir(this.#dir, { recursive: true });
    const file = this.#file(key);
    // Escritura atómica: dos hooks en paralelo no dejan un JSON a medias.
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(entry), 'utf8');
    await rename(tmp, file);
  }

  async #read(key: string): Promise<{ value: unknown; expiresAt: number } | undefined> {
    try {
      return JSON.parse(await readFile(this.#file(key), 'utf8'));
    } catch {
      return undefined;
    }
  }

  #file(key: string): string {
    return join(this.#dir, `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`);
  }
}
