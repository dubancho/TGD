import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { VigiaConfig } from '@vigia/contracts';
import { DEFAULT_CONFIG } from '@vigia/core';
import { parse } from 'yaml';

export const CONFIG_FILE = '.vigia/config.yaml';

export interface LoadedConfig {
  config: VigiaConfig;
  /** Problema al leer la configuración; se usó la de por defecto en lo que no se pudo leer. */
  warning?: string;
}

/**
 * Lee `.vigia/config.yaml` y la combina con `DEFAULT_CONFIG` sección por sección: lo que el
 * archivo no trae queda con su valor por defecto. Sin archivo, la configuración por defecto.
 */
export async function loadConfig(projectRoot: string): Promise<LoadedConfig> {
  let text: string;
  try {
    text = await readFile(join(projectRoot, CONFIG_FILE), 'utf8');
  } catch {
    return { config: DEFAULT_CONFIG };
  }
  let data: unknown;
  try {
    data = parse(text);
  } catch (e) {
    const reason = e instanceof Error ? e.message.split('\n')[0] : String(e);
    return { config: DEFAULT_CONFIG, warning: `${CONFIG_FILE} no es YAML válido (${reason})` };
  }
  if (data === null || data === undefined) return { config: DEFAULT_CONFIG };
  if (!isObject(data))
    return { config: DEFAULT_CONFIG, warning: `${CONFIG_FILE} debe ser un objeto` };
  return { config: mergeConfig(DEFAULT_CONFIG, data) };
}

/** Une por sección: objetos se combinan un nivel, listas y valores se reemplazan. */
export function mergeConfig(base: VigiaConfig, data: Record<string, unknown>): VigiaConfig {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(data)) {
    if (!(key in base) && key !== 'onError') continue;
    const current = (base as unknown as Record<string, unknown>)[key];
    out[key] = isObject(current) && isObject(value) ? { ...current, ...value } : value;
  }
  return out as unknown as VigiaConfig;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
