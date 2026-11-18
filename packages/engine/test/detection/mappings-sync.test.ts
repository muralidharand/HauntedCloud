import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ALERT_ROWS, MAPPING_ROWS, guardProves, type Proves } from '../../src/detection/mappings';

/**
 * Keeps `detection/mappings.ts` and the two tables of `.kiro/steering/detection-coverage.md`
 * identical (the fix cost rubric has the same kind of test). A change to either alone fails here.
 */
const steering = readFileSync(fileURLToPath(new URL('../../../../.kiro/steering/detection-coverage.md', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

function tableAfter(heading: string): string[][] {
  const start = steering.indexOf(heading);
  if (start < 0) throw new Error(`heading not found: ${heading}`);
  const lines = steering.slice(start + heading.length).split('\n');
  const rows: string[][] = [];
  let inTable = false;
  for (const line of lines) {
    if (line.startsWith('|')) {
      inTable = true;
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      if (cells.every((c) => /^-+$/.test(c))) continue;
      rows.push(cells);
    } else if (inTable) break;
  }
  return rows.slice(1); // drop the header
}

const urlsOf = (cell: string): string[] => [...cell.matchAll(/https:\/\/[^\s)|]+/g)].map((m) => m[0]);
const provesOf = (cell: string): Proves => (cell.startsWith('true, false') ? 'both' : cell.startsWith('false only') ? 'false-only' : cell.startsWith('none') ? 'none' : (() => { throw new Error(`proves: ${cell}`); })());

const mappingTable = tableAfter('## Mapping table (edge kind to log source), verified');
const alertTable = tableAfter('## Alerts (GuardDuty, never sets `logged`)');

describe('mapping rows equal the steering table', () => {
  it('has the same number of rows, in the same order, with the same edge text', () => {
    expect(MAPPING_ROWS.map((r) => r.edge)).toEqual(mappingTable.map((c) => c[0]));
  });
  it('has the same `Proves`, date and URLs per row', () => {
    mappingTable.forEach((cells, i) => {
      const row = MAPPING_ROWS[i]!;
      expect(row.proves, row.id).toBe(provesOf(cells[2]!));
      expect(row.verifiedOn, row.id).toBe(cells[3]);
      expect([...row.docs], row.id).toEqual(urlsOf(cells[4]!));
    });
  });
  it('has a source exactly when the row proves something', () => {
    for (const row of MAPPING_ROWS) expect(row.source === null, row.id).toBe(row.proves === 'none');
  });
  it('has unique ids', () => {
    expect(new Set(MAPPING_ROWS.map((r) => r.id)).size).toBe(MAPPING_ROWS.length);
  });
});

describe('alert rows equal the steering table', () => {
  it('has the same edge text, family, date and URLs per row', () => {
    expect(ALERT_ROWS.map((r) => r.edge)).toEqual(alertTable.map((c) => c[0]));
    alertTable.forEach((cells, i) => {
      const row = ALERT_ROWS[i]!;
      expect(`\`${row.family}\``, row.id).toBe(cells[1]!.replace(/ \(.*$/, ''));
      expect(row.verifiedOn, row.id).toBe(cells[2]);
      expect([...row.docs], row.id).toEqual(urlsOf(cells[3]!));
    });
  });
});

describe('verification metadata', () => {
  const today = new Date().toISOString().slice(0, 10);
  const all = [...MAPPING_ROWS, ...ALERT_ROWS];
  it('every row has an ISO date that is not in the future', () => {
    for (const row of all) {
      expect(row.verifiedOn, row.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(row.verifiedOn <= today, row.id).toBe(true);
    }
  });
  it('every URL is on docs.aws.amazon.com', () => {
    for (const row of all) for (const url of row.docs) expect(new URL(url).hostname, row.id).toBe('docs.aws.amazon.com');
  });
  it('a row without a page is a `none` row (so it can only give null)', () => {
    for (const row of MAPPING_ROWS) if (row.docs.length === 0) expect(row.proves, row.id).toBe('none');
    for (const row of ALERT_ROWS) expect(row.docs.length, row.id).toBeGreaterThan(0);
  });
});

describe('the proves guard', () => {
  it('a false-only row never yields true and a none row always yields null', () => {
    for (const row of MAPPING_ROWS) {
      for (const verdict of [true, false, null] as const) {
        const { logged } = guardProves(row, verdict);
        if (row.proves === 'false-only') expect(logged === true, row.id).toBe(false);
        if (row.proves === 'none') expect(logged, row.id).toBeNull();
        if (row.proves === 'both') expect(logged, row.id).toBe(verdict);
      }
    }
  });
  it('a false-only row keeps false and turns true into null', () => {
    const row = MAPPING_ROWS.find((r) => r.proves === 'false-only')!;
    expect(guardProves(row, false).logged).toBe(false);
    expect(guardProves(row, true)).toEqual({ logged: null, unverified: true });
  });
});
