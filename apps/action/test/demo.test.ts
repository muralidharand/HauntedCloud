/** The demo script: pure parts, the git part in a temporary repository, and what the demo diff reports. */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { diffScans, loadPlanScan } from '@hauntedcloud/engine';
import { afterAll, describe, expect, it } from 'vitest';
import {
  appendDoor,
  baseFileContent,
  buildDemoFiles,
  DEMO_BRANCH,
  DEMO_DIR,
  DOOR_ADDRESS,
  patchPlanWithDoor,
  refusals,
} from '../../../scripts/lib/demo-pr.mjs';
import { REPO } from './helpers';

const read = (rel: string): string => readFileSync(join(REPO, rel), 'utf8');
const lf = (text: string): string => text.replace(/\r\n/g, '\n');

describe('demo files (pure part)', () => {
  const files = buildDemoFiles(read);

  it('BASE names the asylum and the head is the asylum plus exactly the door block', () => {
    expect(files.base).toBe('asylum\n');
    expect(baseFileContent()).toBe('asylum\n');
    const asylum = lf(read('fixtures/haunted-houses/asylum/main.tf'));
    expect(files.tf.startsWith(asylum.replace(/\n+$/, ''))).toBe(true);
    expect(files.tf).toContain('resource "aws_lambda_function_url" "live"');
    expect(files.tf).toContain('INTENTIONALLY VULNERABLE');
    expect(appendDoor('a\n\n', 'b\n')).toBe('a\n\nb\n');
  });

  it('the patched plan adds only the door and leaves the input alone', () => {
    const asylum = JSON.parse(read('fixtures/haunted-houses/asylum/plan.json'));
    const before = JSON.stringify(asylum);
    const patched = patchPlanWithDoor(asylum) as typeof asylum;
    expect(JSON.stringify(asylum)).toBe(before);
    const addresses = (p: typeof asylum): string[] => p.resource_changes.map((r: { address: string }) => r.address);
    expect(addresses(patched).filter((a) => !addresses(asylum).includes(a))).toEqual([DOOR_ADDRESS]);
    expect(() => patchPlanWithDoor({ planned_values: { root_module: { resources: [] } } })).toThrow();
  });

  it('refuses a dirty tree and an existing branch', () => {
    expect(refusals({ statusPorcelain: '', branchExists: false })).toEqual([]);
    expect(refusals({ statusPorcelain: ' M a.txt\n', branchExists: false })).toHaveLength(1);
    expect(refusals({ statusPorcelain: '', branchExists: true })[0]).toContain(DEMO_BRANCH);
    expect(refusals({ statusPorcelain: ' M a\n', branchExists: true })).toHaveLength(2);
  });
});

describe('the demo diff', () => {
  it('reports a new entry point and new attack paths, and the asylum files are not part of it', () => {
    const files = buildDemoFiles(read);
    const base = loadPlanScan({ label: 'base', plan: read('fixtures/haunted-houses/asylum/plan.json') });
    const head = loadPlanScan({ label: 'head', plan: files.plan, sourceFiles: [{ name: 'main.tf', text: files.tf }] });
    if (!base.ok || !head.ok) throw new Error('cannot load the demo plans');
    const report = diffScans(base.scan, head.scan);
    expect(report.newEntryPoints).toEqual([`entry:${DOOR_ADDRESS}`]);
    expect(report.counts.newPaths).toBeGreaterThanOrEqual(1);
    expect(report.closedPaths).toEqual([]);
  });
});

describe('scripts/demo-pr.mjs in a temporary repository', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'demo-pr-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  const script = (cwd: string, ...args: string[]) => spawnSync(process.execPath, ['scripts/demo-pr.mjs', ...args], { cwd, env, encoding: 'utf8' });

  function makeRepo(name: string): string {
    const dir = join(tmp, name);
    for (const rel of ['scripts/demo-pr.mjs', 'scripts/lib', 'fixtures/haunted-houses/asylum/main.tf', 'fixtures/haunted-houses/asylum/plan.json']) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      cpSync(join(REPO, rel), join(dir, rel), { recursive: true });
    }
    git(dir, 'init', '-q');
    git(dir, 'add', '-A');
    expect(git(dir, 'commit', '-qm', 'base').status).toBe(0);
    return dir;
  }

  it('creates the branch with one commit that touches only demo/, and never pushes', () => {
    const dir = makeRepo('ok');
    const r = script(dir, '--handwritten');
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
    expect(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim()).toBe(DEMO_BRANCH);
    const changed = git(dir, 'diff', '--name-only', 'HEAD~1', 'HEAD').stdout.trim().split('\n').sort();
    expect(changed).toEqual([`${DEMO_DIR}/BASE`, `${DEMO_DIR}/README.md`, `${DEMO_DIR}/main.tf`, `${DEMO_DIR}/plan.json`]);
    expect(git(dir, 'status', '--porcelain').stdout).toBe('');
    expect(git(dir, 'remote').stdout.trim()).toBe('');
    expect(r.stdout).toContain('git push');
    expect(readFileSync(join(dir, DEMO_DIR, 'BASE'), 'utf8')).toBe('asylum\n');
  });

  it('refuses a dirty tree and an existing branch, and changes nothing', () => {
    const dirty = makeRepo('dirty');
    mkdirSync(join(dirty, 'x'));
    cpSync(join(REPO, 'package.json'), join(dirty, 'x', 'file.txt'));
    const r1 = script(dirty, '--handwritten');
    expect(r1.status).toBe(1);
    expect(r1.stderr).toContain('not clean');
    expect(existsSync(join(dirty, DEMO_DIR))).toBe(false);

    const again = makeRepo('again');
    git(again, 'branch', DEMO_BRANCH);
    const r2 = script(again, '--handwritten');
    expect(r2.status).toBe(1);
    expect(r2.stderr).toContain('already exists');
    expect(existsSync(join(again, DEMO_DIR))).toBe(false);
  });

  it('stops before touching git when Terraform is missing and --handwritten is not given', () => {
    const dir = makeRepo('noterraform');
    const r = spawnSync(process.execPath, ['scripts/demo-pr.mjs'], { cwd: dir, env: { ...env, TERRAFORM_BIN: join(tmp, 'no-such-terraform') }, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('terraform was not found');
    expect(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim()).not.toBe(DEMO_BRANCH);
    expect(existsSync(join(dir, DEMO_DIR))).toBe(false);
  });
});
