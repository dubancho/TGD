/**
 * Contratos compartidos de Vigía.
 * Única fuente de tipos entre core, adapters, cli y packs. No depende de ningún otro paquete
 * y no contiene lógica: solo tipos y constantes.
 */

/** Sube el número mayor cuando un cambio rompa a core, adapters o packs. */
export const CONTRACTS_VERSION = '1.3.0';

// ─── Eventos ────────────────────────────────────────────────────────────────

export type Ide = 'copilot' | 'cursor' | 'claude-code' | 'git' | 'ci';

/** Momento del ciclo del agente en que llega el evento. */
export type EventKind = 'pre-shell' | 'pre-read' | 'pre-edit' | 'post-edit' | 'stop';

/** Eventos válidos, para validar lo que llega por la línea de comandos. */
export const EVENT_KINDS: readonly EventKind[] = [
  'pre-shell',
  'pre-read',
  'pre-edit',
  'post-edit',
  'stop',
];

export interface HookEvent {
  ide: Ide;
  kind: EventKind;
  /** Raíz del proyecto. */
  cwd: string;
  /** Sesión del agente, si el IDE la expone. Permite agrupar el log y el reporte. */
  sessionId?: string;
  /** Comando de shell en `pre-shell`. */
  command?: string;
  /** Ruta relativa a `cwd` en eventos de lectura o edición. */
  filePath?: string;
  /**
   * Contenido nuevo del archivo en eventos de edición. En `post-edit`, si el IDE no lo manda,
   * el motor lo lee del disco.
   */
  content?: string;
  /** Payload original del IDE, solo para depuración y log. */
  raw: unknown;
}

// ─── Hallazgos y decisión ───────────────────────────────────────────────────

export type Severity = 'low' | 'medium' | 'high' | 'critical';

/** Severidades que producen `deny`. */
export const BLOCKING_SEVERITIES: readonly Severity[] = ['high', 'critical'];

export interface Finding {
  /** Id estable, p. ej. `js/sql-concat` o `pkg/not-found`. */
  ruleId: string;
  severity: Severity;
  /** Motivo, dirigido al modelo. */
  message: string;
  /** Alternativa concreta que el agente puede aplicar. */
  fix?: string;
  cwe?: `CWE-${number}`;
  location?: { file: string; line: number };
  /** Paquete o recurso afectado, p. ej. `lodash`. Las excepciones de la configuración se aplican sobre este campo. */
  subject?: string;
}

/** Hallazgo que se dejó pasar por una excepción explícita de la configuración. */
export interface SuppressedFinding extends Finding {
  reason: string;
}

export interface Decision {
  /** El MVP no usa `ask`: no todos los IDE lo aplican. */
  action: 'allow' | 'deny';
  findings: Finding[];
  suppressed: SuppressedFinding[];
  /** Texto que vuelve al modelo. Vacío cuando no hay nada que decirle. */
  agentMessage: string;
  latencyMs: number;
}

// ─── Adaptadores ────────────────────────────────────────────────────────────

/** Lo que `vigia hook` le devuelve al IDE. */
export interface AdapterOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/**
 * Traduce entre el formato de un IDE y el motor (F15 a F17). `vigia hook <ide> <evento>`
 * llama a `parse` con el JSON que el IDE manda por stdin y devuelve lo que diga `render`.
 */
export interface Adapter {
  ide: Ide;
  /** Payload del IDE → evento del motor. Lanza si el payload no sirve para ese evento. */
  parse(kind: EventKind, raw: unknown, cwd: string): HookEvent;
  /** Decisión del motor → respuesta en el formato que el IDE entiende (JSON y/o código de salida). */
  render(decision: Decision, event: HookEvent): AdapterOutput;
}

// ─── Checks y packs ─────────────────────────────────────────────────────────

export interface Cache {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
}

export interface Context {
  config: VigiaConfig;
  /** Caché clave-valor con TTL, compartida entre checks. */
  cache: Cache;
}

export interface Check {
  /** Prefijo del `ruleId` de sus hallazgos, p. ej. `pkg` o `js`. */
  id: string;
  appliesTo: readonly EventKind[];
  /**
   * Qué hacer si el check falla o se pasa del presupuesto. `deny` = falla cerrada:
   * se bloquea porque no se pudo verificar. Por defecto `allow` (queda en el log).
   */
  onError?: OnError;
  /**
   * Extensiones que atiende, en minúsculas y con punto (`.ts`). En eventos con `filePath`, el motor
   * no llama al check si el archivo no coincide. Sin definir = cualquier archivo.
   */
  fileExtensions?: readonly string[];
  run(event: HookEvent, ctx: Context): Promise<Finding[]>;
}

export type OnError = 'allow' | 'deny';

export type Ecosystem = 'npm' | 'pypi';

export interface PackageRef {
  ecosystem: Ecosystem;
  name: string;
  /** Versión o rango tal como lo escribió el agente. Sin versión = la última. */
  version?: string;
}

export interface InstallParser {
  /** Devuelve los paquetes que instala el comando, o null si no es un comando de instalación. */
  parse(command: string): PackageRef[] | null;
}

export interface Pack {
  id: string;
  detect(projectRoot: string): Promise<boolean>;
  checks: readonly Check[];
  installParsers: readonly InstallParser[];
}

// ─── Fuentes externas (puertos) ─────────────────────────────────────────────

export interface PublishedVersion {
  version: string;
  /** ISO 8601. */
  publishedAt: string;
  /** Tiene preinstall, install o postinstall. */
  hasInstallScripts: boolean;
}

export interface PackageInfo {
  ecosystem: Ecosystem;
  name: string;
  exists: boolean;
  latest?: string;
  versions: Record<string, PublishedVersion>;
}

/** Registro de paquetes (npm, PyPI). Implementado en core; falso en pruebas. */
export interface PackageRegistry {
  lookup(ecosystem: Ecosystem, name: string): Promise<PackageInfo>;
}

export interface Advisory {
  /** Id de OSV, p. ej. `GHSA-35jh-r3h4-6jhm`. */
  id: string;
  aliases: string[];
  summary: string;
  severity: Severity;
  /** Primera versión corregida, si existe. */
  fixedIn?: string;
}

/** Base de vulnerabilidades (OSV). */
export interface AdvisorySource {
  query(ecosystem: Ecosystem, name: string, version: string): Promise<Advisory[]>;
}

// ─── Log ────────────────────────────────────────────────────────────────────

/** Una línea de `.vigia/log/*.jsonl`. */
export interface LogEntry {
  /** ISO 8601. */
  ts: string;
  sessionId?: string;
  ide: Ide;
  kind: EventKind;
  /** Comando o archivo que motivó el evento. */
  target?: string;
  action: Decision['action'];
  ruleIds: string[];
  suppressedRuleIds: string[];
  latencyMs: number;
}

// ─── Configuración ──────────────────────────────────────────────────────────

export interface VigiaConfig {
  packs: string[];
  packages: {
    minReleaseAgeHours: number;
    blockInstallScripts: 'deny' | 'warn' | 'off';
    /** Excepciones explícitas: siempre con motivo. */
    allow: { name: string; reason: string }[];
  };
  rules: { disabled: string[] };
  protectedPaths: string[];
  /** Compuerta de fase: carpetas que no se editan sin `specs/<feature>/plan.md`. */
  phase?: { protectedDirs: string[] };
  sources: { osv: boolean };
  /** Presupuesto total por evento. Si un check se pasa, se aplica su `onError`. */
  timeoutMs: number;
  /** Sobrescribe `Check.onError` por id de check, p. ej. `{ pkg: 'allow' }` en una red sin acceso al registro. */
  onError?: Record<string, OnError>;
}
