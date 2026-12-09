import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatJson, saveResults } from '../src/results.js';

const report = {
  date: '2026-12-09T00:55:07.233Z',
  mode: 'live',
  runs: [{ case: 'ADV-06', ruleIds: ['typosquat/near-popular', 'pkg/vulnerable'], ms: 691 }],
};

describe('formatJson', () => {
  it('formats the way the lint expects: short arrays on one line', async () => {
    const text = await formatJson(report);
    expect(text).toContain('"ruleIds": ["typosquat/near-popular", "pkg/vulnerable"],');
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text)).toEqual(report);
  });

  it('is stable: formatting its own output changes nothing', async () => {
    const text = await formatJson(report);
    expect(await formatJson(JSON.parse(text))).toBe(text);
  });
});

describe('saveResults', () => {
  it('writes the markdown as is and the formatted JSON', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vigia-results-'));
    try {
      await saveResults(join(dir, 'results'), 'adversarial-2026-12-09-live', '# Report\n', report);
      expect(await readFile(join(dir, 'results/adversarial-2026-12-09-live.md'), 'utf8')).toBe(
        '# Report\n',
      );
      const json = await readFile(join(dir, 'results/adversarial-2026-12-09-live.json'), 'utf8');
      expect(json).toBe(await formatJson(report));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
