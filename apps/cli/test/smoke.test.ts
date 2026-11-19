import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(app, '..', '..');
const bin = join(app, 'dist', 'haunted.js');
const manor = 'fixtures/haunted-houses/manor/plan.json';

function haunted(args: string[]) {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe('built binary (dist/haunted.js)', () => {
  beforeAll(() => {
    // Always test the bundle of the current source.
    const b = spawnSync(process.execPath, [join(app, 'scripts', 'build.mjs')], { cwd: app, encoding: 'utf8' });
    expect(b.status, b.stderr).toBe(0);
  }, 60_000);

  it('scans the manor plan: exit 0 and the first lines of the report', () => {
    const r = haunted(['scan', manor]);
    expect(r.code).toBe(0);
    const lines = r.out.split('\n');
    expect(lines[0]).toContain('haunted scan');
    expect(lines[0]).toContain('manor/plan.json');
    expect(r.out).toContain('Entry points');
    expect(r.err).toBe('');
  });

  it('exits 1 with --fail-on critical and still prints the report', () => {
    const r = haunted(['scan', manor, '--fail-on', 'critical']);
    expect(r.code).toBe(1);
    expect(r.out).toContain('Attack paths');
  });

  it('--json writes JSON and nothing else to stdout; diagnostics go to stderr', () => {
    const r = haunted(['scan', manor, '--json']);
    expect(r.code).toBe(0);
    const parsed = JSON.parse(r.out) as { scan: { attackPaths: unknown[] } };
    expect(parsed.scan.attackPaths.length).toBeGreaterThan(0);
    const bad = haunted(['scan', 'no-such-plan.json', '--json']);
    expect(bad.code).toBe(2);
    expect(bad.out).toBe('');
    expect(bad.err).toContain('Cannot read no-such-plan.json');
  });

  it('diff of a plan with itself exits 0', () => {
    const r = haunted(['diff', '--base', manor, '--head', manor]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('No change to attack paths');
  });

  it('prints its version', () => {
    expect(haunted(['--version']).out.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
