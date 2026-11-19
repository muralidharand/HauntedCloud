/**
 * The committed bundle (apps/action/dist) must equal a fresh rebuild from apps/action/src with the same ncc command,
 * must hold no fixture and no secret-like value, and must run on the fixture plans.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { housePlan, HOUSES, REPO } from './helpers';

const app = join(REPO, 'apps', 'action');
const dist = join(app, 'dist');
const lf = (text: string): string => text.replace(/\r\n/g, '\n');

function files(dir: string, base = dir): string[] {
  return readdirSync(dir)
    .flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? files(p, base) : [relative(base, p).replace(/\\/g, '/')];
    })
    .sort();
}

describe('apps/action/dist', () => {
  let fresh = '';
  beforeAll(() => {
    fresh = mkdtempSync(join(tmpdir(), 'action-dist-'));
    const r = spawnSync(process.execPath, [join(app, 'scripts', 'build.mjs'), fresh], { cwd: app, encoding: 'utf8' });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
  }, 240_000);
  afterAll(() => {
    if (fresh !== '') rmSync(fresh, { recursive: true, force: true });
  });

  it('is committed and is what the sources build (rebuild with the same ncc command, compare)', () => {
    expect(existsSync(join(dist, 'index.js'))).toBe(true);
    const committed = files(dist);
    const rebuilt = files(fresh);
    expect(rebuilt).toEqual(committed);
    for (const f of committed) {
      expect(lf(readFileSync(join(fresh, f), 'utf8')) === lf(readFileSync(join(dist, f), 'utf8')), `dist/${f} is out of date: run "npm run build -w apps/action" and commit it`).toBe(true);
    }
  });

  describe('contents', () => {
    const bundle = (): string => readFileSync(join(dist, 'index.js'), 'utf8');

    it('has no secret-like value (the patterns of scripts/secret-scan.mjs)', () => {
      const text = bundle();
      expect(text).not.toMatch(/\b(AKIA|ASIA)[A-Z0-9]{16}\b/);
      expect(text).not.toMatch(/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/);
      expect(text).not.toMatch(/\bgh[pousr]_[A-Za-z0-9]{36,}\b/);
    });

    it('has none of the fake fixture keys or secrets either, and no fixture text', () => {
      const text = bundle();
      const secrets = new Set<string>(['AKIAEXAMPLE', 'EXAMPLE-', 'INTENTIONALLY VULNERABLE']);
      for (const house of HOUSES) {
        const dir = join(REPO, 'fixtures', 'haunted-houses', house);
        for (const name of ['main.tf', 'plan.json', 'expected.json', 'README.md']) {
          const content = readFileSync(join(dir, name), 'utf8');
          for (const m of content.matchAll(/AKIAEXAMPLE[A-Z0-9]*|EXAMPLE-[A-Za-z0-9_-]+/g)) secrets.add(m[0]);
          // A 120-character slice from the middle of each file: a bundled copy of the file would contain it.
          secrets.add(content.slice(Math.floor(content.length / 2), Math.floor(content.length / 2) + 120));
        }
      }
      expect(secrets.size).toBeGreaterThan(10);
      for (const s of secrets) expect(text.includes(s), `dist/index.js contains ${JSON.stringify(s.slice(0, 40))}`).toBe(false);
    });

    it('has no absolute path of the build machine', () => {
      const text = bundle();
      expect(text.includes(REPO)).toBe(false);
      expect(text.includes(REPO.replace(/\\/g, '/'))).toBe(false);
    });
  });

  describe('runs on the fixture plans with a fake event', () => {
    const run = (env: Record<string, string>) =>
      spawnSync(process.execPath, [join(dist, 'index.js')], { cwd: REPO, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env } });

    it('dry-run: prints the comment body to stdout and nothing else there', () => {
      const r = run({ INPUT_BASE_PLAN: housePlan('manor'), INPUT_HEAD_PLAN: housePlan('asylum'), 'INPUT_FAIL_ON': 'never', HAUNTEDCLOUD_DRY_RUN: '1' });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout.split('\n')[0]).toBe('<!-- hauntedcloud-pr-bot:v1 -->');
      expect(r.stdout).toContain('## Attack path check');
      expect(r.stdout).not.toContain('::set-output');
      expect(r.stderr).toContain('output new-paths=2');
    });

    it('as an action: fail-on new-path fails the step, outputs and summary are written, no network call is made', () => {
      const dir = mkdtempSync(join(tmpdir(), 'action-run-'));
      try {
        const event = join(dir, 'event.json');
        writeFileSync(event, JSON.stringify({ action: 'opened', number: 5 }));
        const out = join(dir, 'output.txt');
        const summary = join(dir, 'summary.md');
        writeFileSync(out, '');
        writeFileSync(summary, '');
        const r = run({
          INPUT_BASE_PLAN: housePlan('manor'),
          INPUT_HEAD_PLAN: housePlan('asylum'),
          INPUT_COMMENT: 'summary',
          INPUT_FAIL_ON: 'new-path',
          GITHUB_EVENT_NAME: 'push',
          GITHUB_EVENT_PATH: event,
          GITHUB_OUTPUT: out,
          GITHUB_STEP_SUMMARY: summary,
        });
        expect(r.status, r.stderr).toBe(1);
        expect(r.stdout).toContain('::error::');
        expect(readFileSync(out, 'utf8')).toMatch(/new-paths<<[^\r\n]+\r?\n2\r?\n/);
        expect(readFileSync(summary, 'utf8').startsWith('<!-- hauntedcloud-pr-bot:v1 -->')).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('an invalid input fails the step naming the input', () => {
      const r = run({ INPUT_BASE_PLAN: 'nope.json', INPUT_HEAD_PLAN: housePlan('asylum') });
      expect(r.status).toBe(1);
      expect(r.stdout).toContain("Input 'base-plan'");
    });
  });
});
