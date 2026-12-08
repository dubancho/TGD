import type { Finding } from '@vigia/contracts';

/** Limit per finding: what the agent reads must fit in one line of context. */
export const MAX_FINDING_MESSAGE = 400;
/** Limit for the whole message, so many findings don't flood the context. */
export const MAX_AGENT_MESSAGE = 1500;

/**
 * One line per finding: `[rule] reason → action`. Without a concrete action, a generic one
 * the agent can actually do (stop and ask), never a vague "check security".
 */
export function formatFinding(f: Finding): string {
  const action = f.fix?.trim() || 'Stop and ask the user to confirm before continuing.';
  const line = `[${f.ruleId}] ${f.message.trim()} → ${action}`;
  return line.length > MAX_FINDING_MESSAGE ? `${line.slice(0, MAX_FINDING_MESSAGE - 1)}…` : line;
}

/**
 * Message sent back to the model. On `deny` it explains what was blocked and what to do instead;
 * on `allow` with warnings, it lists them so the agent takes them into account.
 */
export function formatAgentMessage(blocking: Finding[], warnings: Finding[]): string {
  if (blocking.length === 0 && warnings.length === 0) return '';
  const parts: string[] = [];
  if (blocking.length > 0) {
    parts.push("Vigía (TGD) blocked this action. Don't repeat it as is; apply the alternative:");
    parts.push(...blocking.map(formatFinding));
  }
  if (warnings.length > 0) {
    parts.push(blocking.length > 0 ? 'Also:' : 'Vigía (TGD) allowed the action with warnings:');
    parts.push(...warnings.map(formatFinding));
  }
  let text = '';
  for (const [i, part] of parts.entries()) {
    const next = text ? `${text}\n${part}` : part;
    if (next.length > MAX_AGENT_MESSAGE) {
      return `${text}\n(+${parts.length - i} more in .vigia/log)`;
    }
    text = next;
  }
  return text;
}
