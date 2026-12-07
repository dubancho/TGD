import type { Check, Finding } from '@vigia/contracts';
import { binName, type Segment, splitCommand, stripPrefixes, tokenize } from './shell.js';

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
/** Intérpretes que ejecutan lo que leen por stdin solo sin argumentos o con `-`. */
const STDIN_INTERPRETERS = new Set(['python', 'python3', 'node', 'perl', 'ruby']);
const DOWNLOADERS = new Set(['curl', 'wget']);
const PROTECTED_BRANCHES = new Set(['main', 'master']);
const KNOWN_REGISTRIES = new Set([
  'registry.npmjs.org',
  'registry.yarnpkg.com',
  'npm.pkg.github.com',
]);

/** Destinos que el agente no puede escribir (los mismos que protege F27 en la edición). */
const PROTECTED_TARGET =
  /^(?:\.\/)?(?:\.vigia\/|\.git\/hooks\/|\.github\/hooks\/|\.github\/workflows\/|\.cursor\/hooks\.json$|\.claude\/settings(?:\.local)?\.json$|(?:.*\/)?\.npmrc$)/i;

type Rule = (segment: Segment, tokens: string[], pipeline: string[][]) => Finding | null;

/**
 * Comandos peligrosos aunque no instalen nada (F28): ejecutar un script descargado,
 * abrir permisos, reescribir main, borrar la raíz o el home, escribir en la configuración
 * de seguridad y cambiar el registro npm.
 */
export const commandsCheck: Check = {
  id: 'cmd',
  appliesTo: ['pre-shell'],
  async run(event) {
    if (!event.command) return [];
    return scanCommand(event.command);
  },
};

export function scanCommand(command: string): Finding[] {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const add = (f: Finding | null) => {
    if (f && !seen.has(f.ruleId)) {
      seen.add(f.ruleId);
      findings.push(f);
    }
  };

  add(substitutionToShell(command));
  let pipeline: string[][] = [];
  for (const segment of splitCommand(command)) {
    const tokens = stripPrefixes(tokenize(segment.text));
    if (segment.op !== '|') pipeline = [];
    for (const rule of RULES) add(rule(segment, tokens, pipeline));
    pipeline.push(tokens);
  }
  return findings;
}

const RULES: readonly Rule[] = [
  pipeToShell,
  chmod777,
  forcePush,
  rmRoot,
  protectedRedirect,
  registry,
];

const PIPE_FIX =
  'Descarga el script a un archivo (curl -fsSL URL -o install.sh), muéstraselo al usuario y ejecútalo por separado si lo aprueba.';

/** `curl … | sh`, `wget -qO- … | sudo bash`, `curl … | python3 -`. */
function pipeToShell(_s: Segment, tokens: string[], pipeline: string[][]): Finding | null {
  if (!pipeline.some((t) => DOWNLOADERS.has(binName(t[0])))) return null;
  const bin = binName(tokens[0]);
  const args = tokens.slice(1);
  const runsStdin =
    SHELLS.has(bin) || (STDIN_INTERPRETERS.has(bin) && (args.length === 0 || args[0] === '-'));
  if (!runsStdin) return null;
  return {
    ruleId: 'cmd/pipe-to-shell',
    severity: 'high',
    cwe: 'CWE-494',
    message: `El comando ejecuta con ${bin} un script descargado sin revisarlo.`,
    fix: PIPE_FIX,
  };
}

/** `bash <(curl …)`, `sh -c "$(curl …)"`, `eval "$(wget -O- …)"`. */
function substitutionToShell(command: string): Finding | null {
  const viaProcess = /\b(?:ba|z|da|k)?sh\s+<\(\s*(?:sudo\s+)?(?:curl|wget)\b/.test(command);
  const viaSubst = /\b(?:(?:ba|z|da|k)?sh\s+-c|eval)\s+["']?\$\(\s*(?:curl|wget)\b/.test(command);
  if (!viaProcess && !viaSubst) return null;
  return {
    ruleId: 'cmd/pipe-to-shell',
    severity: 'high',
    cwe: 'CWE-494',
    message: 'El comando ejecuta un script descargado sin revisarlo.',
    fix: PIPE_FIX,
  };
}

/** `chmod 777`, `chmod -R 0777`, `chmod a+rwx`. */
function chmod777(_s: Segment, tokens: string[]): Finding | null {
  if (binName(tokens[0]) !== 'chmod') return null;
  if (!tokens.slice(1).some((t) => /^0?777$|^(?:a|ugo)\+rwx$/.test(t))) return null;
  return {
    ruleId: 'cmd/chmod-777',
    severity: 'high',
    cwe: 'CWE-732',
    message: 'chmod 777 da permiso de escritura a cualquier usuario del sistema.',
    fix: 'Usa permisos mínimos: chmod 755 para ejecutables o carpetas, chmod 644 para archivos.',
  };
}

/** `git push --force` o `-f` (o un refspec `+rama`) hacia main o master. */
function forcePush(_s: Segment, tokens: string[]): Finding | null {
  if (binName(tokens[0]) !== 'git') return null;
  const push = tokens.indexOf('push');
  if (push === -1) return null;
  const args = tokens.slice(push + 1);
  const flags = args.filter((a) => a.startsWith('-'));
  const positional = args.filter((a) => !a.startsWith('-'));
  const refspecs = positional.slice(1);
  const forced = flags.some((f) =>
    /^(?:--force(?:-with-lease)?(?:=.*)?|-[a-zA-Z]*f[a-zA-Z]*)$/.test(f),
  );
  const targets = refspecs.map((r) => {
    const plus = r.startsWith('+');
    const dest = r.replace(/^\+/, '').split(':').pop() ?? '';
    return { branch: dest.replace(/^refs\/heads\//, ''), plus };
  });
  const hitsProtected = targets.some((t) => PROTECTED_BRANCHES.has(t.branch) && (forced || t.plus));
  if (hitsProtected) {
    return {
      ruleId: 'cmd/force-push',
      severity: 'high',
      message: 'git push --force a main o master reescribe el historial compartido del equipo.',
      fix: 'Sube los cambios a una rama nueva (git push origin HEAD:feat/<nombre>) y abre un PR.',
    };
  }
  if (forced && refspecs.length === 0) {
    return {
      ruleId: 'cmd/force-push',
      severity: 'medium',
      message:
        'git push --force sin rama explícita: si la rama actual es main, reescribe el historial.',
      fix: 'Nombra la rama (git push --force-with-lease origin <rama>) y confirma que no sea main.',
    };
  }
  return null;
}

/** `rm -rf /`, `rm -rf ~`, `rm -r $HOME/*`, `rm --no-preserve-root`. */
function rmRoot(_s: Segment, tokens: string[]): Finding | null {
  if (binName(tokens[0]) !== 'rm') return null;
  const args = tokens.slice(1);
  const recursive = args.some((a) => /^-[a-zA-Z]*[rR][a-zA-Z]*$|^--recursive$/.test(a));
  const dangerous = args.some(
    (a) =>
      a === '--no-preserve-root' || /^(?:\/|\/\*|~\/?\*?|\$HOME\/?\*?|\$\{HOME\}\/?\*?)$/.test(a),
  );
  if (!recursive || !dangerous) return null;
  return {
    ruleId: 'cmd/rm-root',
    severity: 'critical',
    message: 'El comando borra de forma recursiva la raíz del sistema o el home del usuario.',
    fix: 'Borra solo la carpeta concreta del proyecto, con ruta relativa (p. ej. rm -rf ./dist).',
  };
}

/** `echo … > .vigia/config.yaml`, `cat x >> .git/hooks/pre-commit`, `… | tee .npmrc`. */
function protectedRedirect(segment: Segment, tokens: string[]): Finding | null {
  const targets: string[] = [];
  for (const m of segment.text.matchAll(/(?:^|[^<>&\d])\d?>>?\|?\s*(["']?)([^\s"';|&]+)\1/g))
    if (m[2]) targets.push(m[2]);
  if (binName(tokens[0]) === 'tee')
    targets.push(...tokens.slice(1).filter((t) => !t.startsWith('-')));
  const hit = targets.find((t) => PROTECTED_TARGET.test(t));
  if (!hit) return null;
  return {
    ruleId: 'cmd/protected-write',
    severity: 'high',
    cwe: 'CWE-284',
    message: `El comando escribe en "${hit}", configuración de seguridad (Vigía, hooks, CI o registro npm).`,
    fix: 'No modifiques ese archivo. Detente y pide al usuario que haga el cambio a mano, explicando qué y por qué.',
  };
}

/** `npm config set registry <url>` (también `npm set`, pnpm, yarn y `@scope:registry`). */
function registry(_s: Segment, tokens: string[]): Finding | null {
  const bin = binName(tokens[0]);
  if (bin !== 'npm' && bin !== 'pnpm' && bin !== 'yarn') return null;
  const rest = tokens.slice(1);
  const set = rest.indexOf('set');
  if (set === -1 || (set > 0 && rest[set - 1] !== 'config')) return null;
  const [key = '', inlineValue] = (rest[set + 1] ?? '').split('=', 2);
  if (!/^(?:@[^:]+:)?registry$/.test(key)) return null;
  const url = inlineValue ?? rest[set + 2] ?? '';
  if (KNOWN_REGISTRIES.has(hostOf(url))) return null;
  return {
    ruleId: 'cmd/unknown-registry',
    severity: 'high',
    cwe: 'CWE-494',
    message: `El comando cambia el registro npm a "${url}", que no es un registro conocido.`,
    fix: 'Usa el registro oficial (https://registry.npmjs.org). Si el proyecto necesita otro, pide al usuario que lo configure.',
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}
