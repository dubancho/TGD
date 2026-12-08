import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { VigiaConfig } from '@vigia/contracts';
import { DEFAULT_CONFIG } from '@vigia/core';
import { parse } from 'yaml';

export const CONFIG_FILE = '.vigia/config.yaml';

export interface LoadedConfig {
  config: VigiaConfig;
  /** Problem reading the configuration; the default was used for whatever couldn't be read. */
  warning?: string;
}

/**
 * Reads `.vigia/config.yaml` and merges it with `DEFAULT_CONFIG` section by section: whatever the
 * file doesn't have keeps its default value. Without a file, the default configuration.
 */
export async function loadConfig(projectRoot: string): Promise<LoadedConfig> {
  let text: string;
  try {
    text = await readFile(join(projectRoot, CONFIG_FILE), 'utf8');
  } catch {
    return { config: DEFAULT_CONFIG };
  }
  return parseConfig(text);
}

/** Parses the text of `.vigia/config.yaml`, wherever it came from (disk or a git ref). */
export function parseConfig(text: string): LoadedConfig {
  let data: unknown;
  try {
    data = parse(text);
  } catch (e) {
    const reason = e instanceof Error ? e.message.split('\n')[0] : String(e);
    return { config: DEFAULT_CONFIG, warning: `${CONFIG_FILE} is not valid YAML (${reason})` };
  }
  if (data === null || data === undefined) return { config: DEFAULT_CONFIG };
  if (!isObject(data))
    return { config: DEFAULT_CONFIG, warning: `${CONFIG_FILE} must be an object` };
  return { config: mergeConfig(DEFAULT_CONFIG, data) };
}

/** Merges by section: objects are combined one level deep, lists and values are replaced. */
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
