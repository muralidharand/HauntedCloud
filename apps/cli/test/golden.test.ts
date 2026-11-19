import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { goldenCases, GOLDEN_DIR } from './golden/cases';

const cases = goldenCases();

describe('CLI golden outputs', () => {
  it('covers every house, command and format', () => {
    // 3 houses x 4 formats x (scan, scan --tf, diff same, diff fixed)
    expect(cases.filter((c) => !c.path.startsWith('demo/'))).toHaveLength(48);
  });

  it.each(cases.map((c) => [c.path, c] as const))('%s matches the golden file (run `npm run goldens -w apps/cli` to rewrite)', (path, c) => {
    const file = join(GOLDEN_DIR, path);
    expect(existsSync(file), `missing golden file ${path}`).toBe(true);
    expect(c.stdout).toBe(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
  });

  it('closes paths when the fix set is applied and reports no change for the same plan', () => {
    for (const c of cases) {
      if (c.path.endsWith('diff-same.txt')) expect(c.stdout, c.path).toContain('No change to attack paths');
      if (c.path.endsWith('diff-fixed.txt')) {
        expect(c.stdout, c.path).toContain('Closed attack paths');
        expect(c.exitCode, c.path).toBe(0);
      }
    }
  });
});
