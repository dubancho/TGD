/** Helpers to read payloads. Adapters only translate: nothing is decided here. */

export type Payload = Record<string, unknown>;

export function isObject(value: unknown): value is Payload {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asPayload(raw: unknown): Payload {
  if (!isObject(raw)) throw new Error('the payload is not an object');
  return raw;
}

/** Tool arguments: they come as an object or as JSON inside a string. */
export function toArgs(value: unknown): Payload {
  if (isObject(value)) return value;
  if (typeof value !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** First text field that exists among several possible names. */
export function text(source: Payload, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

export function required(value: string | undefined, field: string): string {
  if (!value) throw new Error(`missing ${field}`);
  return value;
}

/** Forward slashes, and without the `/` that sometimes precedes a Windows drive (`/c:/…`). */
export function slashed(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/([a-z]:)/i, '$1');
}

/**
 * Path relative to the project root, as `HookEvent.filePath` requires. A path outside is
 * left absolute: the paths checks still see it. On Windows it's case-insensitive.
 */
export function projectPath(file: string, root: string): string {
  const path = slashed(file);
  const base = slashed(root).replace(/\/+$/, '');
  if (!base) return path;
  const fold = /^[a-z]:/i.test(base) ? (s: string) => s.toLowerCase() : (s: string) => s;
  return fold(path).startsWith(`${fold(base)}/`) ? path.slice(base.length + 1) : path;
}
