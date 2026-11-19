import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runScan, type RunScanOptions } from '../src/run-scan';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures', 'haunted-houses');
const house = (name: string, tf = false) => ({
  plan: { name: `${name}/plan.json`, text: readFileSync(join(root, name, 'plan.json'), 'utf8') },
  tf: tf ? [{ name: `${name}/main.tf`, text: readFileSync(join(root, name, 'main.tf'), 'utf8') }] : [],
});
const base: RunScanOptions = { format: 'human', failOn: 'never', top: 5, version: '0.0.0-test' };
const EMPTY_PLAN = JSON.stringify({ format_version: '1.2', planned_values: { root_module: { resources: [] } } });

describe('runScan', () => {
  it('rejects a plan that is not a plan (exit 2, diagnostics on stderr)', () => {
    const r = runScan({ name: 'bad.json', text: '{"a":1}' }, [], base);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toMatch(/error: not a Terraform plan/);
  });
  it('rejects invalid JSON', () => {
    expect(runScan({ name: 'x.json', text: '{' }, [], base).exitCode).toBe(2);
  });
  it('says so and exits 0 when there is no attack path', () => {
    const r = runScan({ name: 'empty.json', text: EMPTY_PLAN }, [], { ...base, failOn: 'high' });
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain('No attack path from the internet to a crown jewel.');
  });
  it('prints the sections in order with severity, detection and a snippet fix', () => {
    const h = house('manor');
    const r = runScan(h.plan, h.tf, base);
    const at = ['Entry points', 'Attack paths', 'Choke point', 'Minimal fix set', 'Fixes'].map((s) => r.stdout.indexOf(s));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(r.stdout).toMatch(/\[critical\] risk \d+/);
    expect(r.stdout).toMatch(/visibility unknown|first seen at step \d+ of \d+|never logged/);
    expect(r.stdout).toContain('apply this to');
    expect(r.stdout).not.toContain('--- a/');
    expect(r.exitCode).toBe(0);
  });
  it('shows a unified diff when .tf files are given', () => {
    const h = house('manor', true);
    expect(runScan(h.plan, h.tf, base).stdout).toContain('--- a/manor/main.tf');
  });
  it('says a fix needs a value instead of inventing one', () => {
    const h = house('possessed-lab');
    expect(runScan(h.plan, h.tf, base).stdout).toMatch(/needs a value: Repository/);
  });
  it('fails per --fail-on and still prints everything', () => {
    const h = house('manor');
    const r = runScan(h.plan, h.tf, { ...base, failOn: 'critical' });
    expect(r.exitCode).toBe(1);
    expect(r.stdout).toContain('Attack paths');
  });
  it('states the hidden count and does not fail on hidden paths', () => {
    const h = house('manor');
    const r = runScan(h.plan, h.tf, { ...base, failOn: 'critical', minRisk: 100 });
    expect(r.stdout).toContain('1 path below risk 100 not shown');
    expect(r.exitCode).toBe(0);
  });
  it('keeps --json unfiltered and parseable with severities', () => {
    const h = house('manor');
    const r = runScan(h.plan, h.tf, { ...base, format: 'json', minRisk: 100 });
    const parsed = JSON.parse(r.stdout) as { scan: { attackPaths: unknown[] }; severities: Record<string, string> };
    expect(parsed.scan.attackPaths).toHaveLength(1);
    expect(Object.values(parsed.severities)).toEqual(['critical']);
    expect(r.stdout.endsWith('\n')).toBe(true);
  });
  it('writes SARIF with the hidden-count note and markdown with a table', () => {
    const h = house('manor');
    const sarif = JSON.parse(runScan(h.plan, h.tf, { ...base, format: 'sarif', minRisk: 100 }).stdout) as { runs: { results: unknown[]; properties: { hiddenBelowRisk: number } }[] };
    expect(sarif.runs[0]?.results).toHaveLength(0);
    expect(sarif.runs[0]?.properties.hiddenBelowRisk).toBe(1);
    const md = runScan(h.plan, h.tf, { ...base, format: 'markdown' }).stdout;
    expect(md).toContain('| Severity | Risk | Path | Detection |');
    expect(md).toContain('```mermaid');
  });
});
