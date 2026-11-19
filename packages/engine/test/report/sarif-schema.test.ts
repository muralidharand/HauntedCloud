import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { diffScans, renderSarif, sarifItemFromChange, sarifItemFromPath } from '../../src/index';
import { HOUSES, loadHouseScan, scanChain } from '../diff/helpers';
import { hostileNodes, makeChange } from './helpers';

// The schema is draft-04; ajv 8 compiles it after the top-level `$schema` and `id` are removed (schemas/SOURCE.md).
const schema = JSON.parse(readFileSync(fileURLToPath(new URL('./schemas/sarif-2.1.0.json', import.meta.url)), 'utf8')) as Record<string, unknown>;
delete schema.$schema;
delete schema.id;
const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
const validate = ajv.compile(schema);

const check = (text: string): void => {
  const ok = validate(JSON.parse(text));
  expect(ok, JSON.stringify(validate.errors?.slice(0, 3))).toBe(true);
};

describe('SARIF output validates against the SARIF 2.1.0 schema', () => {
  it('rejects a wrong version (the validator is live)', () => {
    expect(validate({ version: '2.0.0', runs: [] })).toBe(false);
  });
  it.each(HOUSES)('scan of %s', (house) => {
    const s = loadHouseScan(house).scan;
    expect(s.attackPaths.length).toBeGreaterThan(0);
    check(renderSarif(s.attackPaths.map(sarifItemFromPath), { version: '0.1.0' }));
    check(renderSarif(s.attackPaths.map(sarifItemFromPath), { version: '0.1.0', minRisk: 50 }));
  });
  it.each(HOUSES)('diff into %s', (house) => {
    const other = HOUSES[(HOUSES.indexOf(house) + 1) % HOUSES.length] as string;
    const report = diffScans(loadHouseScan(other).scan, loadHouseScan(house).scan);
    expect(report.newPaths.length).toBeGreaterThan(0);
    check(renderSarif(report.newPaths.map(sarifItemFromChange), { version: '0.1.0' }));
  });
  it('empty result', () => {
    check(renderSarif([], { version: '0.1.0' }));
    check(renderSarif([], { version: '0.1.0', minRisk: 10 }));
  });
  it('generated chain diff', () => {
    const r = diffScans(scanChain({ reads: false }), scanChain({ extraDoor: true }));
    check(renderSarif(r.newPaths.map(sarifItemFromChange), { version: '0.1.0' }));
  });
  it('hostile names and file names', () => {
    const c = makeChange({ nodes: hostileNodes, file: 'dir with space/ma"in#1.tf' });
    check(renderSarif([sarifItemFromChange(c)], { version: '0.1.0' }));
  });
});
