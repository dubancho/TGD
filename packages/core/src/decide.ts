import {
  BLOCKING_SEVERITIES,
  type Decision,
  type Finding,
  type SuppressedFinding,
} from '@vigia/contracts';

const BLOCKING = new Set(BLOCKING_SEVERITIES);

/** Convierte hallazgos en una decisión. Cualquier high o critical no suprimido produce `deny`. */
export function decide(
  findings: Finding[],
  latencyMs = 0,
  suppressed: SuppressedFinding[] = [],
): Decision {
  const blocking = findings.filter((f) => BLOCKING.has(f.severity));
  return {
    action: blocking.length > 0 ? 'deny' : 'allow',
    findings,
    suppressed,
    agentMessage: blocking.map((f) => (f.fix ? `${f.message} ${f.fix}` : f.message)).join('\n'),
    latencyMs,
  };
}
