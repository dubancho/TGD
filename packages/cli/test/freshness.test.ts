import { describe, expect, it } from 'vitest';
import { rulesAgeWarning } from '../src/freshness.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');

describe('rulesAgeWarning', () => {
  it('warns when the rules are older than the limit', () => {
    expect(rulesAgeWarning('2026-11-01', 30, NOW)).toMatch(/37 days old \(from 2026-11-01\)/);
  });

  it('stays quiet inside the limit, without a date, or with the limit at 0', () => {
    expect(rulesAgeWarning('2026-11-20', 30, NOW)).toBeUndefined();
    expect(rulesAgeWarning(undefined, 30, NOW)).toBeUndefined();
    expect(rulesAgeWarning('2026-01-01', 0, NOW)).toBeUndefined();
    expect(rulesAgeWarning('not a date', 30, NOW)).toBeUndefined();
  });

  it('uses 30 days when the configured limit is not a valid number', () => {
    expect(rulesAgeWarning('2026-11-01', 'soon', NOW)).toBeDefined();
    expect(rulesAgeWarning('2026-11-20', -1, NOW)).toBeUndefined();
  });

  it('a shorter limit warns sooner', () => {
    expect(rulesAgeWarning('2026-11-20', 7, NOW)).toMatch(/18 days old/);
  });
});
