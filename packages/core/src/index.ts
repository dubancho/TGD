import type { Decision, Finding } from '@vigia/contracts';

/** Severidades que bloquean la acción del agente. */
const BLOCKING = new Set<Finding['severity']>(['high', 'critical']);

/**
 * Decide a partir de los hallazgos. Implementación mínima de F01;
 * el motor completo (registro de checks, presupuesto de tiempo, mensajes) llega en F03 y F09.
 */
export function decide(findings: Finding[], latencyMs = 0): Decision {
  const blocking = findings.filter((f) => BLOCKING.has(f.severity));
  return {
    action: blocking.length > 0 ? 'deny' : 'allow',
    findings,
    agentMessage: blocking.map((f) => (f.fix ? `${f.message} ${f.fix}` : f.message)).join('\n'),
    latencyMs,
  };
}
