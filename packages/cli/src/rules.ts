import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RulesPack } from '@vigia/contracts';
import { newerPack, parseRulesPack } from '@vigia/core';
import { BUNDLED_RULES_PATH } from '@vigia/rules';

/** Where `vigia update` leaves the downloaded pack. Agents can't edit it: `.vigia/**` is protected. */
export const PROJECT_RULES_FILE = '.vigia/rules/rules.json';

export interface LoadedRules {
  /** Every valid pack: the bundled one and the downloaded one. All of them apply. */
  packs: RulesPack[];
  /** The most recent pack, for the freshness warning and `vigia update`. */
  latest?: RulesPack;
  /** For a person: why a pack was skipped. Never blocks. */
  warning?: string;
}

/**
 * The rules packs in effect: the one shipped with this build and the one `vigia update` downloaded.
 * Both apply. Packs only add restrictions, so running both is safe, and a project file with a
 * later date but fewer rules can't replace the bundled ones. A pack that fails validation is
 * skipped with a warning.
 */
export async function loadRules(
  cwd: string,
  bundledPath: string = BUNDLED_RULES_PATH,
): Promise<LoadedRules> {
  const warnings: string[] = [];
  const read = async (path: string, label: string) => {
    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch {
      return undefined;
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      warnings.push(`${label} is not valid JSON`);
      return undefined;
    }
    const { pack, errors } = parseRulesPack(value);
    if (!pack) warnings.push(`${label} was skipped: ${errors.slice(0, 3).join('; ')}`);
    return pack;
  };
  const project = await read(join(cwd, PROJECT_RULES_FILE), PROJECT_RULES_FILE);
  const bundled = await read(bundledPath, 'the bundled rules pack');
  const latest = newerPack(project, bundled);
  const warning = warnings.length > 0 ? warnings.join('. ') : undefined;
  return {
    packs: [bundled, project].filter((p): p is RulesPack => p !== undefined),
    ...(latest ? { latest } : {}),
    ...(warning ? { warning } : {}),
  };
}
