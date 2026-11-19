import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES, loadPlanScan } from '../../src/index';

const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;
const planText = (house: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/plan.json`, import.meta.url)), 'utf8');

describe('loadPlanScan', () => {
  it.each(HOUSES)('loads the %s plan', (house) => {
    const r = loadPlanScan({ label: `${house}/plan.json`, plan: planText(house) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.scan.attackPaths.length).toBeGreaterThan(0);
    expect(r.resources.length).toBeGreaterThan(0);
    expect(r.remediation).not.toBeNull();
  });

  it('accepts an already parsed object', () => {
    const r = loadPlanScan({ label: 'a.json', plan: JSON.parse(planText('manor')) as object });
    expect(r.ok).toBe(true);
  });

  it('reports invalid JSON as an error diagnostic and does not throw', () => {
    const r = loadPlanScan({ label: 'bad.json', plan: '{ not json' });
    expect(r.ok).toBe(false);
    expect(r.diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });

  it('reports a plan of the wrong shape', () => {
    const r = loadPlanScan({ label: 'shape.json', plan: '[1, 2, 3]' });
    expect(r.ok).toBe(false);
    expect(r.diagnostics.length).toBeGreaterThan(0);
  });

  it('refuses an oversize file and names the limit', () => {
    const r = loadPlanScan({ label: 'huge.json', plan: ' '.repeat(MAX_FILE_BYTES + 1) });
    expect(r.ok).toBe(false);
    expect(r.diagnostics).toEqual([
      expect.objectContaining({ severity: 'error', origin: 'input', file: 'huge.json', message: expect.stringContaining('20 MB') }),
    ]);
  });

  it('carries .tf source files without parsing them', () => {
    const tf = { name: 'main.tf', text: 'this is { not valid hcl' };
    const withTf = loadPlanScan({ label: 'p.json', plan: planText('manor'), sourceFiles: [tf] });
    const without = loadPlanScan({ label: 'p.json', plan: planText('manor') });
    expect(withTf.ok && without.ok).toBe(true);
    if (!withTf.ok || !without.ok) return;
    expect(withTf.scan).toEqual(without.scan);
    expect(withTf.diagnostics).toEqual(without.diagnostics);
  });

  it('is deterministic', () => {
    const a = loadPlanScan({ label: 'p.json', plan: planText('asylum') });
    const b = loadPlanScan({ label: 'p.json', plan: planText('asylum') });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.scan).toEqual(b.scan);
    expect(a.diagnostics).toEqual(b.diagnostics);
  });

  it('gives the same scan for a shuffled resource order', () => {
    const plan = JSON.parse(planText('asylum')) as { planned_values: { root_module: { resources: unknown[] } } };
    const shuffled = JSON.parse(planText('asylum')) as typeof plan;
    shuffled.planned_values.root_module.resources.reverse();
    const a = loadPlanScan({ label: 'p.json', plan });
    const b = loadPlanScan({ label: 'p.json', plan: shuffled });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(b.scan).toEqual(a.scan);
  });

  it('honours kPathsPerJewel', () => {
    const one = loadPlanScan({ label: 'p.json', plan: planText('asylum'), kPathsPerJewel: 1 });
    const five = loadPlanScan({ label: 'p.json', plan: planText('asylum') });
    expect(one.ok && five.ok).toBe(true);
    if (!one.ok || !five.ok) return;
    expect(one.scan.attackPaths.length).toBeLessThanOrEqual(five.scan.attackPaths.length);
  });
});
