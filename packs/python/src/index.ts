import { readdir } from 'node:fs/promises';
import type { Pack } from '@vigia/contracts';
import { pipInstallParser } from './install-parser.js';
import { pythonCodeCheck } from './rules/index.js';

export { normalizeName, pipInstallParser } from './install-parser.js';
export { pythonCodeCheck, SQL_CONCAT_RULE, scanPython } from './rules/index.js';

const MARKERS = /^(?:pyproject\.toml|setup\.py|setup\.cfg|Pipfile|requirements[\w.-]*\.txt)$/;

/** There's a Python project at the root: `pyproject.toml`, `setup.py`, `requirements*.txt`… */
export async function detectPython(projectRoot: string): Promise<boolean> {
  try {
    return (await readdir(projectRoot)).some((f) => MARKERS.test(f));
  } catch {
    return false;
  }
}

/** python pack: detector, install parser and the concatenated SQL rule. */
export const pack: Pack = {
  id: 'python',
  detect: detectPython,
  checks: [pythonCodeCheck],
  installParsers: [pipInstallParser],
};
