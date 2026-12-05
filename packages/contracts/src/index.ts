/**
 * Contratos compartidos de Vigía.
 * Única fuente de tipos entre core, adapters, cli y packs. No depende de ningún otro paquete.
 */

export type Ide = 'copilot' | 'cursor' | 'claude-code' | 'git' | 'ci';

/** Momento del ciclo del agente en que llega el evento. */
export type EventKind = 'pre-shell' | 'pre-read' | 'pre-edit' | 'post-edit' | 'stop';

export interface HookEvent {
  ide: Ide;
  kind: EventKind;
  /** Raíz del proyecto. */
  cwd: string;
  command?: string;
  filePath?: string;
  /** Contenido nuevo del archivo en eventos de edición. */
  content?: string;
  /** Payload original del IDE, solo para depuración y log. */
  raw: unknown;
}

export type Severity = 'low' | 'medium' | 'high' | 'critical';

export interface Finding {
  /** Id estable, p. ej. `js/sql-concat`. */
  ruleId: string;
  severity: Severity;
  message: string;
  /** Alternativa concreta que el agente puede aplicar. */
  fix?: string;
  cwe?: `CWE-${number}`;
  location?: { file: string; line: number };
}

export interface Decision {
  /** El MVP no usa `ask`: no todos los IDE lo aplican. */
  action: 'allow' | 'deny';
  findings: Finding[];
  /** Texto que vuelve al modelo. */
  agentMessage: string;
  latencyMs: number;
}

export interface Context {
  config: VigiaConfig;
  /** Caché clave-valor con TTL, compartida entre checks. */
  cache: {
    get<T>(key: string): Promise<T | undefined>;
    set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  };
}

export interface Check {
  id: string;
  appliesTo: readonly EventKind[];
  run(event: HookEvent, ctx: Context): Promise<Finding[]>;
}

export interface PackageRef {
  ecosystem: 'npm' | 'pypi';
  name: string;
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

export interface VigiaConfig {
  packs: string[];
  packages: {
    minReleaseAgeHours: number;
    blockInstallScripts: 'deny' | 'warn' | 'off';
    allow: { name: string; reason: string }[];
  };
  rules: { disabled: string[] };
  protectedPaths: string[];
  sources: { osv: boolean };
}
