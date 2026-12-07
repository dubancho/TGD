import { readFileSync } from 'node:fs';
import type { Decision } from '@vigia/contracts';

export const payload = (ide: string, name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`./payloads/${ide}/${name}.json`, import.meta.url), 'utf8'));

const base = { findings: [], suppressed: [], latencyMs: 1 };

export const DENY: Decision = { ...base, action: 'deny', agentMessage: 'Usa: npm install lodash' };
export const ALLOW: Decision = { ...base, action: 'allow', agentMessage: '' };
export const WARN: Decision = { ...base, action: 'allow', agentMessage: 'Aviso de Vigía' };
