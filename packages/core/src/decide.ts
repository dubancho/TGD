import {
  BLOCKING_SEVERITIES,
  type Decision,
  type Finding,
  type SuppressedFinding,
} from '@vigia/contracts';
import { formatAgentMessage } from './message.js';

const BLOCKING = new Set(BLOCKING_SEVERITIES);

/** Turns findings into a decision. Any high or critical finding that isn't suppressed produces `deny`. */
export function decide(
  findings: Finding[],
  latencyMs = 0,
  suppressed: SuppressedFinding[] = [],
): Decision {
  const blocking = findings.filter((f) => BLOCKING.has(f.severity));
  // `low` only goes to the log: internal failures or noise the agent can't fix.
  const warnings = findings.filter((f) => f.severity === 'medium');
  return {
    action: blocking.length > 0 ? 'deny' : 'allow',
    findings,
    suppressed,
    agentMessage: formatAgentMessage(blocking, warnings),
    latencyMs,
  };
}
