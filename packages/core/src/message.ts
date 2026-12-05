import type { Finding } from '@vigia/contracts';

/** Tope por hallazgo: lo que el agente lee debe caber en una línea de contexto. */
export const MAX_FINDING_MESSAGE = 400;
/** Tope del mensaje completo, para no inundar el contexto cuando hay muchos hallazgos. */
export const MAX_AGENT_MESSAGE = 1500;

/**
 * Una línea por hallazgo: `[regla] motivo → acción`. Sin acción concreta, una genérica
 * que el agente sí puede ejecutar (detenerse y preguntar), nunca un "revisa la seguridad".
 */
export function formatFinding(f: Finding): string {
  const action = f.fix?.trim() || 'Detente y pide confirmación al usuario antes de seguir.';
  const line = `[${f.ruleId}] ${f.message.trim()} → ${action}`;
  return line.length > MAX_FINDING_MESSAGE ? `${line.slice(0, MAX_FINDING_MESSAGE - 1)}…` : line;
}

/**
 * Mensaje que vuelve al modelo. En `deny` explica qué se bloqueó y qué hacer en su lugar;
 * en `allow` con advertencias, las lista para que el agente las tenga en cuenta.
 */
export function formatAgentMessage(blocking: Finding[], warnings: Finding[]): string {
  if (blocking.length === 0 && warnings.length === 0) return '';
  const parts: string[] = [];
  if (blocking.length > 0) {
    parts.push('Vigía (TGD) bloqueó esta acción. No la repitas igual; aplica la alternativa:');
    parts.push(...blocking.map(formatFinding));
  }
  if (warnings.length > 0) {
    parts.push(
      blocking.length > 0 ? 'Además:' : 'Vigía (TGD) permitió la acción con advertencias:',
    );
    parts.push(...warnings.map(formatFinding));
  }
  let text = '';
  for (const [i, part] of parts.entries()) {
    const next = text ? `${text}\n${part}` : part;
    if (next.length > MAX_AGENT_MESSAGE) {
      return `${text}\n(+${parts.length - i} más en .vigia/log)`;
    }
    text = next;
  }
  return text;
}
