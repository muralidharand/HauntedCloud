import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runCli } from '../src/main';
import { runDiff, type RunDiffOptions } from '../src/run-diff';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures', 'haunted-houses');
const manorText = readFileSync(join(root, 'manor', 'plan.json'), 'utf8');
const manorTf = { name: 'manor/main.tf', text: readFileSync(join(root, 'manor', 'main.tf'), 'utf8') };

/** The manor plan without one resource: the "before" of a change that adds it. */
function without(address: string): string {
  const plan = JSON.parse(manorText) as {
    planned_values: { root_module: { resources: { address: string }[] } };
    resource_changes: { address: string }[];
    configuration: { root_module: { resources: { address: string }[] } };
  };
  plan.planned_values.root_module.resources = plan.planned_values.root_module.resources.filter((r) => r.address !== address);
  plan.resource_changes = plan.resource_changes.filter((r) => r.address !== address);
  plan.configuration.root_module.resources = plan.configuration.root_module.resources.filter((r) => r.address !== address);
  return JSON.stringify(plan);
}

const manor = { name: 'manor/plan.json', text: manorText };
const without_door = { name: 'before/plan.json', text: without('aws_security_group.web') };
const options: RunDiffOptions = { format: 'human', failOn: 'new-path', version: '0.0.0-test' };

describe('runDiff', () => {
  it('reports a new door: new entry point and path, exit 1 with new-path', () => {
    const r = runDiff(without_door, manor, [], options);
    expect(r.stdout).toContain('New attack paths');
    expect(r.stdout).toContain('New entry points');
    expect(r.stdout).toMatch(/This change opens 1 new entry point and 1 new attack path/);
    expect(r.stdout).toContain('Fixes for the new paths');
    expect(r.exitCode).toBe(1);
  });

  it('does not fail with --fail-on never, and shows a diff with .tf files', () => {
    const r = runDiff(without_door, manor, [manorTf], { ...options, failOn: 'never' });
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain('--- a/manor/main.tf');
  });

  it('reports a closed path in the other direction and exits 0', () => {
    const r = runDiff(manor, without_door, [], options);
    expect(r.stdout).toContain('Closed attack paths');
    expect(r.stdout).toMatch(/closes 1 attack path/);
    expect(r.stdout).toContain('Entry points closed');
    expect(r.exitCode).toBe(0);
  });

  it('says there is no change for the same plan', () => {
    const r = runDiff(manor, manor, [], options);
    expect(r.stdout).toContain('No change to attack paths');
    expect(r.exitCode).toBe(0);
  });

  it('states the hidden count and still fails new-path on a newly reachable jewel', () => {
    const r = runDiff(without_door, manor, [], { ...options, minRisk: 100 });
    expect(r.stdout).toContain('1 path below risk 100 not shown');
    expect(r.exitCode).toBe(1); // new-path also counts a newly reachable crown jewel, which has no risk score
  });

  it('writes JSON with base, head and report; markdown with marker; SARIF with one result per new path', () => {
    const json = JSON.parse(runDiff(without_door, manor, [], { ...options, format: 'json' }).stdout) as {
      base: { severities: object };
      head: { severities: object };
      report: { counts: { newPaths: number } };
    };
    expect(json.report.counts.newPaths).toBe(1);
    expect(Object.keys(json)).toEqual(['base', 'head', 'report']);

    const md = runDiff(without_door, manor, [], { ...options, format: 'markdown' }).stdout;
    expect(md.split('\n')[0]).toBe('<!-- hauntedcloud-pr-bot:v1 -->');
    expect(md).toContain('```mermaid');
    const noMarker = runDiff(without_door, manor, [], { ...options, format: 'markdown', marker: false }).stdout;
    expect(noMarker).not.toContain('hauntedcloud-pr-bot');

    const sarif = JSON.parse(runDiff(without_door, manor, [], { ...options, format: 'sarif' }).stdout) as { runs: { results: unknown[] }[] };
    expect(sarif.runs[0]?.results).toHaveLength(1);
  });

  it('names the file when a plan is invalid (exit 2, nothing on stdout)', () => {
    const r = runDiff({ name: 'bad.json', text: '{' }, manor, [], options);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('--base bad.json');
    expect(runDiff(manor, { name: 'bad2.json', text: '{"a":1}' }, [], options).stderr).toContain('--head bad2.json');
  });
});

describe('haunted diff (command line)', () => {
  const run = (args: string[]) => {
    let out = '';
    const code = runCli(args, { cwd: join(root, '..', '..'), env: {}, stdoutIsTTY: false, write: (_s, t) => { out += t; } });
    return { code, out };
  };
  it('exits 2 for a missing or unreadable --base or --head', () => {
    expect(run(['diff', '--head', 'fixtures/haunted-houses/manor/plan.json']).code).toBe(2);
    expect(run(['diff', '--base', 'nope.json', '--head', 'fixtures/haunted-houses/manor/plan.json']).code).toBe(2);
  });
  it('exits 0 for the same plan', () => {
    const p = 'fixtures/haunted-houses/manor/plan.json';
    const r = run(['diff', '--base', p, '--head', p]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('No change to attack paths');
  });
  it('rejects two format flags', () => {
    const p = 'fixtures/haunted-houses/manor/plan.json';
    expect(run(['diff', '--base', p, '--head', p, '--json', '--sarif']).code).toBe(2);
  });
});

describe('runDiff --sarif locations', () => {
  const sarif = { ...options, format: 'sarif' as const, failOn: 'never' as const };
  it('prints results without locations and notes it on stderr when no .tf is given', () => {
    const r = runDiff(without_door, manor, [], sarif);
    const results = JSON.parse(r.stdout).runs[0].results;
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].locations).toBeUndefined();
    expect(r.stderr).toContain('no location');
  });
  it('locates results at the resource block when the .tf is given', () => {
    const r = runDiff(without_door, manor, [manorTf], sarif);
    const results = JSON.parse(r.stdout).runs[0].results;
    expect(results[0].locations[0].physicalLocation.region.startLine).toBeGreaterThan(0);
    expect(r.stderr).not.toContain('no location');
  });
});
