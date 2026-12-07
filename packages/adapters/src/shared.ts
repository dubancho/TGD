/** Utilidades para leer payloads. Los adaptadores solo traducen: aquí no se decide nada. */

export type Payload = Record<string, unknown>;

export function isObject(value: unknown): value is Payload {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asPayload(raw: unknown): Payload {
  if (!isObject(raw)) throw new Error('el payload no es un objeto');
  return raw;
}

/** Argumentos de una herramienta: llegan como objeto o como JSON dentro de una cadena. */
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

/** Primer campo de texto que exista entre varios nombres posibles. */
export function text(source: Payload, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

export function required(value: string | undefined, field: string): string {
  if (!value) throw new Error(`falta ${field}`);
  return value;
}

/** Barras `/` y sin la `/` que a veces precede a la unidad de Windows (`/c:/…`). */
export function slashed(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/([a-z]:)/i, '$1');
}

/**
 * Ruta relativa a la raíz del proyecto, como pide `HookEvent.filePath`. Una ruta de fuera se
 * deja absoluta: los checks de rutas la siguen viendo. En Windows no distingue mayúsculas.
 */
export function projectPath(file: string, root: string): string {
  const path = slashed(file);
  const base = slashed(root).replace(/\/+$/, '');
  if (!base) return path;
  const fold = /^[a-z]:/i.test(base) ? (s: string) => s.toLowerCase() : (s: string) => s;
  return fold(path).startsWith(`${fold(base)}/`) ? path.slice(base.length + 1) : path;
}
