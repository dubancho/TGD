import { describe, expect, it } from 'vitest';
import { decide } from '../src/index.js';

describe('decide', () => {
  it('permite cuando no hay hallazgos', () => {
    expect(decide([]).action).toBe('allow');
  });

  it('bloquea ante un hallazgo high o critical', () => {
    const d = decide([
      {
        ruleId: 'js/sql-concat',
        severity: 'high',
        message: 'SQL concatenado.',
        fix: 'Usa parámetros.',
      },
    ]);
    expect(d.action).toBe('deny');
    expect(d.agentMessage).toContain('Usa parámetros.');
  });

  it('solo advierte ante hallazgos low o medium', () => {
    expect(decide([{ ruleId: 'x', severity: 'medium', message: 'm' }]).action).toBe('allow');
  });
});
