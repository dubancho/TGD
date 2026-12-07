import type { Check, Finding } from '@vigia/contracts';

/** Scripts que npm, pnpm y yarn corren solos al instalar, sin que nadie los llame. */
const LIFECYCLE = /"(preinstall|install|postinstall)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
/** Descarga, decodifica o ejecuta código en línea: el patrón de los gusanos de npm. */
const DANGEROUS =
  /\b(?:curl|wget|base64|eval|bash|sh|powershell|iex)\b|https?:\/\/|node\s+-e|\|\s*\w/i;

/**
 * Scripts de instalación en el `package.json` del proyecto: corren en la máquina de cada persona
 * del equipo y en CI al instalar. Si descargan o ejecutan código oculto, se bloquea; si no,
 * se avisa para que el usuario lo revise.
 */
export const manifestCheck: Check = {
  id: 'manifest',
  appliesTo: ['pre-edit'],
  fileExtensions: ['package.json'],
  async run(event) {
    const findings: Finding[] = [];
    for (const m of (event.content ?? '').matchAll(LIFECYCLE)) {
      const [, name = '', script = ''] = m;
      const dangerous = DANGEROUS.test(script);
      findings.push({
        ruleId: 'js/lifecycle-script',
        severity: dangerous ? 'high' : 'medium',
        cwe: 'CWE-506',
        ...(event.filePath ? { location: { file: event.filePath, line: 1 } } : {}),
        message: dangerous
          ? `El script "${name}" del package.json descarga o ejecuta código al instalar: "${script}".`
          : `El script "${name}" del package.json corre solo al instalar las dependencias: "${script}".`,
        fix: dangerous
          ? 'No agregues scripts de instalación que descarguen o ejecuten código. Usa un script con nombre (p. ej. "setup") que el usuario corra a mano.'
          : 'Confirma con el usuario que este script de instalación es necesario.',
      });
    }
    return findings;
  },
};
