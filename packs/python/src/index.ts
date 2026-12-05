import { readdir } from 'node:fs/promises';
import type { Pack } from '@vigia/contracts';
import { pipInstallParser } from './install-parser.js';

export { normalizeName, pipInstallParser } from './install-parser.js';

const MARKERS = /^(?:pyproject\.toml|setup\.py|setup\.cfg|Pipfile|requirements[\w.-]*\.txt)$/;

/** Hay un proyecto Python en la raíz: `pyproject.toml`, `setup.py`, `requirements*.txt`… */
export async function detectPython(projectRoot: string): Promise<boolean> {
  try {
    return (await readdir(projectRoot)).some((f) => MARKERS.test(f));
  } catch {
    return false;
  }
}

/** Pack python: detector y parser de instalación. Las reglas de código llegan en F30. */
export const pack: Pack = {
  id: 'python',
  detect: detectPython,
  checks: [],
  installParsers: [pipInstallParser],
};
