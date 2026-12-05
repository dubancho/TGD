import {
  BLOCKING_SEVERITIES,
  type Decision,
  type Finding,
  type SuppressedFinding,
} from '@vigia/contracts';
import { formatAgentMessage } from './message.js';

const BLOCKING = new Set(BLOCKING_SEVERITIES);

/** Convierte hallazgos en una decisión. Cualquier high o critical no suprimido produce `deny`. */
export function decide(
  findings: Finding[],
  latencyMs = 0,
  suppressed: SuppressedFinding[] = [],
): Decision {
  const blocking = findings.filter((f) => BLOCKING.has(f.severity));
  // `low` queda solo en el log: son fallas internas o ruido que el agente no puede corregir.
  const warnings = findings.filter((f) => f.severity === 'medium');
  return {
    action: blocking.length > 0 ? 'deny' : 'allow',
    findings,
    suppressed,
    agentMessage: formatAgentMessage(blocking, warnings),
    latencyMs,
  };
}
