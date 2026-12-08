import type { Adapter, Ide } from '@vigia/contracts';
import { claudeCodeAdapter } from './claude-code/index.js';
import { copilotAdapter } from './copilot/index.js';
import { cursorAdapter } from './cursor/index.js';

export { claudeCodeAdapter } from './claude-code/index.js';
export { copilotAdapter } from './copilot/index.js';
export { cursorAdapter } from './cursor/index.js';

/** IDEs with an adapter planned for the MVP. Each one lives in its own folder (F15, F16, F17). */
export const SUPPORTED_IDES: readonly Ide[] = ['copilot', 'cursor', 'claude-code'];

/**
 * Adapters available to `vigia hook`. Each feature registers its own here:
 * `copilot` (F15), `cursor` (F16), `claude-code` (F17).
 */
export const ADAPTERS: Partial<Record<Ide, Adapter>> = {
  copilot: copilotAdapter,
  cursor: cursorAdapter,
  'claude-code': claudeCodeAdapter,
};
