import type { Ide } from '@vigia/contracts';

/** IDE con adaptador previsto en el MVP. Cada uno se implementa en su carpeta (F15, F16, F17). */
export const SUPPORTED_IDES: readonly Ide[] = ['copilot', 'cursor', 'claude-code'];
