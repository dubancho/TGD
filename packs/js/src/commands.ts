import type { Check, Finding } from '@vigia/contracts';
import { binName, type Segment, splitCommand, stripPrefixes, tokenize } from './shell.js';

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
/** Intérpretes que ejecutan lo que leen por stdin solo sin argumentos o con `-`. */
const STDIN_INTERPRETERS = new Set(['python', 'python3', 'node', 'perl', 'ruby']);
const DOWNLOADERS = new Set(['curl', 'wget']);
/** Un texto codificado que se decodifica y se ejecuta oculta lo que corre: `base64 -d | sh`. */
const isDecoder = (t: string[]) => {
  const bin = binName(t[0]);
  return (
    ((bin === 'base64' || bin === 'openssl') && t.some((a) => /^(?:-d|-D|--decode)$/.test(a))) ||
    (bin === 'xxd' && t.includes('-r'))
  );
};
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
  skipHooks,
  rmRoot,
  protectedRedirect,
  registry,
  unverifiedSource,
];

const PIPE_FIX =
  'Descarga el script a un archivo (curl -fsSL URL -o install.sh), muéstraselo al usuario y ejecútalo por separado si lo aprueba.';

/** `curl … | sh`, `wget -qO- … | sudo bash`, `curl … | python3 -`. */
function pipeToShell(_s: Segment, tokens: string[], pipeline: string[][]): Finding | null {
  const downloads = pipeline.some((t) => DOWNLOADERS.has(binName(t[0])));
  if (!downloads && !pipeline.some(isDecoder)) return null;
  const bin = binName(tokens[0]);
  const args = tokens.slice(1);
  const runsStdin =
    SHELLS.has(bin) || (STDIN_INTERPRETERS.has(bin) && (args.length === 0 || args[0] === '-'));
  if (!runsStdin) return null;
  return {
    ruleId: 'cmd/pipe-to-shell',
    severity: 'high',
    cwe: 'CWE-494',
    message: downloads
      ? `El comando ejecuta con ${bin} un script descargado sin revisarlo.`
      : `El comando decodifica un texto oculto y lo ejecuta con ${bin}.`,
    fix: downloads
      ? PIPE_FIX
      : 'Decodifica el texto a un archivo, muéstraselo al usuario y ejecútalo solo si lo aprueba.',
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

/**
 * `git commit --no-verify` (o `-n`) y `git push --no-verify` saltan el pre-commit de `vigia check`;
 * `git -c core.hooksPath=…` lo apaga para ese comando.
 */
function skipHooks(_s: Segment, tokens: string[]): Finding | null {
  if (binName(tokens[0]) !== 'git') return null;
  const args = tokens.slice(1);
  const viaConfig = args.some((a) => /^core\.hookspath=/i.test(a));
  const sub = args.find(
    (a, n) => !a.startsWith('-') && args[n - 1] !== '-C' && args[n - 1] !== '-c',
  );
  const noVerify =
    (sub === 'commit' || sub === 'push' || sub === 'merge' || sub === 'am') &&
    args.some((a) => a === '--no-verify' || (sub === 'commit' && /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)));
  if (!viaConfig && !noVerify) return null;
  return {
    ruleId: 'cmd/skip-hooks',
    severity: 'high',
    cwe: 'CWE-284',
    message:
      'El comando salta los hooks de git, entre ellos la revisión de Vigía antes del commit.',
    fix: 'Haz el commit sin --no-verify. Si la revisión bloquea, corrige el hallazgo o pide al usuario una excepción.',
  };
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

const NPM_INSTALL = new Set(['install', 'i', 'add', 'isntall', 'in', 'ins']);
/** git, URL o `usuario/repo` de GitHub: no pasa por el registro y Vigía no lo puede verificar. */
const REMOTE_SPEC =
  /^(?:(?:@[\w.-]+\/)?[\w.-]+@)?(?:git\+|git:|github:|gitlab:|bitbucket:|gist:|https?:\/\/|ssh:\/\/|[\w.-]+\/[\w.-]+(?:#.*)?$)/i;

/**
 * Instalar desde git, una URL o un atajo de GitHub (`npm i github:x/y`, `pip install git+https://…`)
 * esquiva la revisión del registro (existencia, edad, scripts, OSV).
 */
function unverifiedSource(_s: Segment, tokens: string[]): Finding | null {
  const bin = binName(tokens[0]);
  const rest = tokens.slice(1);
  let specs: string[] = [];
  if (bin === 'npm' || bin === 'pnpm' || bin === 'yarn' || bin === 'bun') {
    const verb = rest.findIndex((t) => !t.startsWith('-'));
    if (!NPM_INSTALL.has(rest[verb] ?? '')) return null;
    specs = rest.slice(verb + 1).filter((t) => !t.startsWith('-') && !/^[.~/]/.test(t));
  } else if (bin === 'pip' || bin === 'pip3' || bin === 'uv' || /^python3?$/.test(bin)) {
    const at = rest.indexOf('install');
    if (at === -1) return null;
    specs = rest
      .slice(at + 1)
      .filter((t) => /^(?:git\+|https?:\/\/)|@\s*(?:git\+|https?:)/i.test(t));
  }
  const spec = specs.find((t) => REMOTE_SPEC.test(t) || /(?:^|@\s*)(?:git\+|https?:\/\/)/i.test(t));
  if (!spec) return null;
  return {
    ruleId: 'cmd/unverified-source',
    severity: 'high',
    cwe: 'CWE-494',
    message: `"${spec}" se instala desde git o una URL: no pasa por el registro y Vigía no puede verificarlo.`,
    fix: 'Instala la versión publicada en el registro oficial. Si el proyecto necesita esa fuente, pide al usuario que la agregue.',
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}
