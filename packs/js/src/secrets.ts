import type { Check, Finding, HookEvent } from '@vigia/contracts';

const CWE_HARDCODED = 'CWE-798' as const;

interface Pattern {
  rule: string;
  label: string;
  regex: RegExp;
  /** Variable de entorno sugerida en el `fix`. */
  envVar: string;
}

/** Formatos con prefijo conocido: se reconocen sin mirar el nombre de la variable. */
const PATTERNS: readonly Pattern[] = [
  {
    rule: 'secret/aws-access-key',
    label: 'una llave de acceso de AWS',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    envVar: 'AWS_ACCESS_KEY_ID',
  },
  {
    rule: 'secret/github-token',
    label: 'un token de GitHub',
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/g,
    envVar: 'GITHUB_TOKEN',
  },
  {
    rule: 'secret/jwt',
    label: 'un JWT',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    envVar: 'API_TOKEN',
  },
];

const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;

const SENSITIVE_NAME = /(?:secret|token|passw(?:or)?d|pwd|api[_-]?key|private[_-]?key)/i;
/** `nombre = "valor"`, `nombre: 'valor'`, `"nombre": "valor"`. */
const QUOTED_ASSIGNMENT = /([A-Za-z_$][\w$-]*)["']?\s*[:=]\s*(["'`])([^"'`\s]+)\2/g;
/** `NOMBRE=valor` de archivos .env o shell. */
const ENV_ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^\s"'#]+)\s*$/;

/** Valores que son de documentación o relleno, no secretos. */
const PLACEHOLDER =
  /example|x{4,}|changeme|placeholder|dummy|your[_-]|<[^>]*>|\$\{|\*{3,}|redacted|sample|process\.env/i;

const GENERIC_MIN_LENGTH = 12;
const GENERIC_MIN_ENTROPY = 3.5;
/** En documentación solo cuenta un valor claramente aleatorio. */
const DOCS_MIN_ENTROPY = 4;
/** Un token con prefijo pero de relleno (`ghp_xxxx…`) tiene entropía muy baja. */
const PATTERN_MIN_ENTROPY = 3;

const DOCS_FILE = /(?:\.md|\.mdx|\.example|\.sample|\.template)$/i;

/**
 * Secretos escritos en el código (F24): AWS, GitHub, JWT, llaves privadas y asignaciones
 * de alta entropía a variables sensibles. Sirve para cualquier lenguaje.
 */
export const secretsCheck: Check = {
  id: 'secret',
  appliesTo: ['pre-edit', 'post-edit', 'pre-shell'],
  async run(event: HookEvent): Promise<Finding[]> {
    if (event.kind === 'pre-shell') return scanShellWrite(event.command ?? '');
    if (!event.content) return [];
    return scanSecrets(event.content, event.filePath ?? '');
  },
};

/** El comando deja algo en un archivo: redirección, `tee`, cmdlets o código que escribe. */
const WRITES_FILE = [
  /(?:^|[^<>=&-])\d?>>?\|?\s*(?!&|\/dev\/null|nul\b|\$null\b)["']?[^\s>&|=]/i,
  /(?:^|[|;&(]\s*)(?:sudo\s+)?(?:tee|set-content|add-content|out-file)\b/i,
  /\bsed\s[^|;]*-i\b/,
  /writeFile|appendFile|createWriteStream|write_text|write_bytes|WriteAll|AppendAll|open\([^)]*,\s*["'][wax]b?\+?["']/,
];

/** Escribir un secreto con `echo` o un heredoc es lo mismo que escribirlo con la herramienta. */
export function scanShellWrite(command: string): Finding[] {
  if (!WRITES_FILE.some((re) => re.test(command))) return [];
  const text = command
    .replace(/\\(["'`])/g, '$1')
    .split('\\n')
    .join('\n')
    // Una referencia a variable no es el secreto.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: es el texto literal que reemplaza la variable
    .replace(/\$(?:env:)?\{?[A-Za-z_]\w*\}?/g, '${VAR}');
  // `echo CLAVE=valor >> .env`: cada asignación en su propia línea.
  const assigned = text.match(/\b[A-Za-z_]\w*=[^\s"'<>|;&]+/g) ?? [];

  const found = new Map<string, Finding>();
  for (const { location: _, ...f } of scanSecrets([text, ...assigned].join('\n'), ''))
    found.set(f.ruleId, {
      ...f,
      message: 'El comando escribe un secreto en un archivo. Quedaría expuesto en el repo.',
    });
  return [...found.values()];
}

export function scanSecrets(content: string, file: string): Finding[] {
  const docs = DOCS_FILE.test(file);
  const findings: Finding[] = [];
  const lines = content.split(/\r?\n/);

  lines.forEach((text, i) => {
    const line = i + 1;
    const at = (rule: string, label: string, envVar: string): Finding =>
      finding(rule, label, envVar, file, line);

    if (PRIVATE_KEY.test(text)) {
      findings.push({
        ruleId: 'secret/private-key',
        severity: 'critical',
        cwe: CWE_HARDCODED,
        location: { file, line },
        message: `Hay una llave privada escrita en ${file || 'el archivo'} (línea ${line}). Quedaría expuesta en el historial de git.`,
        fix: 'Guarda la llave en un archivo fuera del repo, agrégalo a .gitignore y lee su ruta con process.env.PRIVATE_KEY_PATH.',
      });
      return;
    }

    let matched = false;
    for (const p of PATTERNS) {
      for (const m of text.matchAll(p.regex)) {
        if (isPlaceholder(m[0]) || entropy(m[0]) < PATTERN_MIN_ENTROPY) continue;
        findings.push(at(p.rule, p.label, p.envVar));
        matched = true;
        break;
      }
    }
    if (matched) return;

    for (const [name, value] of assignments(text)) {
      if (!SENSITIVE_NAME.test(name) || !looksSecret(value, docs)) continue;
      findings.push(at('secret/generic', `un secreto en "${name}"`, toEnvVar(name)));
      break;
    }
  });
  return findings;
}

function* assignments(text: string): Generator<[string, string]> {
  for (const m of text.matchAll(QUOTED_ASSIGNMENT)) {
    if (m[1] && m[3]) yield [m[1], m[3]];
  }
  const env = ENV_ASSIGNMENT.exec(text);
  if (env?.[1] && env[2]) yield [env[1], env[2]];
}

function looksSecret(value: string, docs: boolean): boolean {
  if (value.length < GENERIC_MIN_LENGTH || isPlaceholder(value)) return false;
  return entropy(value) >= (docs ? DOCS_MIN_ENTROPY : GENERIC_MIN_ENTROPY);
}

function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value);
}

/** Entropía de Shannon en bits por carácter. */
export function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / value.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** `dbPassword` → `DB_PASSWORD`; `api-key` → `API_KEY`. */
export function toEnvVar(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

/** El mensaje nunca incluye el valor: el texto va al modelo y al log. */
function finding(rule: string, label: string, envVar: string, file: string, line: number): Finding {
  return {
    ruleId: rule,
    severity: 'critical',
    cwe: CWE_HARDCODED,
    location: { file, line },
    message: `Se encontró ${label} en ${file || 'el archivo'} (línea ${line}). Un secreto en el repo queda expuesto en el historial.`,
    fix: `Mueve el valor a una variable de entorno y léelo con process.env.${envVar}; agrega ${envVar} a .env.example sin valor.`,
  };
}
