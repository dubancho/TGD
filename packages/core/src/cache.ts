import type { Cache } from '@vigia/contracts';

/** In-memory cache with TTL. The disk cache arrived with F08. */
export class MemoryCache implements Cache {
  readonly #store = new Map<string, { value: unknown; expiresAt: number }>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  async get<T>(key: string): Promise<T | undefined> {
    const hit = this.#store.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= this.#now()) {
      this.#store.delete(key);
      return undefined;
    }
    return hit.value as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    this.#store.set(key, { value, expiresAt: this.#now() + ttlSeconds * 1000 });
  }
}
