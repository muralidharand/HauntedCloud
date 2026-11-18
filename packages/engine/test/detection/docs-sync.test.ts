import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ALERT_ROWS, MAPPING_ROWS } from '../../src/detection/mappings';

/** docs/DETECTION_COVERAGE.md lists every verified row of the code (id and documentation URLs). */
const docs = readFileSync(fileURLToPath(new URL('../../../../docs/DETECTION_COVERAGE.md', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

describe('docs/DETECTION_COVERAGE.md', () => {
  it('has a table row for every mapping row, with its proves value and every URL', () => {
    for (const row of MAPPING_ROWS) {
      const line = docs.split('\n').find((l) => l.startsWith(`| ${row.id} |`));
      expect(line, row.id).toBeDefined();
      const proves = row.proves === 'both' ? 'true, false' : row.proves === 'false-only' ? 'false only' : 'none';
      expect(line, row.id).toContain(`| ${proves} |`);
      for (const url of row.docs) expect(line, `${row.id} ${url}`).toContain(url);
    }
  });
  it('names the verification date and the alert pages', () => {
    for (const row of [...MAPPING_ROWS, ...ALERT_ROWS]) expect(docs).toContain(row.verifiedOn);
    for (const row of ALERT_ROWS) for (const url of row.docs) expect(docs).toContain(url);
  });
});
