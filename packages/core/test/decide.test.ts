import { describe, expect, it } from 'vitest';
import { decide } from '../src/index.js';

describe('decide', () => {
  it('allows when there are no findings', () => {
    expect(decide([]).action).toBe('allow');
  });

  it('blocks on a high or critical finding', () => {
    const d = decide([
      {
        ruleId: 'js/sql-concat',
        severity: 'high',
        message: 'SQL concatenado.',
        fix: 'Use parameters.',
      },
    ]);
    expect(d.action).toBe('deny');
    expect(d.agentMessage).toContain('Use parameters.');
  });

  it('only warns on low or medium findings', () => {
    expect(decide([{ ruleId: 'x', severity: 'medium', message: 'm' }]).action).toBe('allow');
  });
});
