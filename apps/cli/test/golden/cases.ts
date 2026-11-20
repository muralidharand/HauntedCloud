/**
 * The golden cases: every output the CLI prints for the three houses. Used by `golden.test.ts` (compares) and
 * `scripts/goldens.mjs` (rewrites, `npm run goldens -w apps/cli`). Nothing here writes files.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlanScan, proposeFixes, renderPatch, type ParameterValues } from '@hauntedcloud/engine';
import { buildDemoFiles } from '../../../../scripts/lib/demo-pr.mjs';
import type { Format } from '../../src/formats';
import type { InputFile } from '../../src/io';
import { runDiff } from '../../src/run-diff';
import { runScan } from '../../src/run-scan';

export const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;
export const FORMATS: readonly Format[] = ['human', 'json', 'markdown', 'sarif'];
export const GOLDEN_VERSION = '0.0.0-golden';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(here, '..', '..', '..', '..');
export const GOLDEN_DIR = here;

export interface GoldenCase {
  /** Path relative to `apps/cli/test/golden/`. */
  path: string;
  /** What the CLI printed to stdout. */
  stdout: string;
  stderr: string;
  exitCode: number;
}

const ext = (format: Format): string => (format === 'human' ? 'txt' : format === 'markdown' ? 'md' : format === 'sarif' ? 'sarif' : 'json');

export function housePlan(house: string): InputFile {
  return { name: `${house}/plan.json`, text: readFileSync(join(REPO_ROOT, 'fixtures', 'haunted-houses', house, 'plan.json'), 'utf8') };
}

export function houseTf(house: string): InputFile[] {
  return [{ name: `${house}/main.tf`, text: readFileSync(join(REPO_ROOT, 'fixtures', 'haunted-houses', house, 'main.tf'), 'utf8') }];
}

/** The one value the possessed lab fix set needs; the same row as the engine's remediation tests. */
const FIX_VALUES: Record<string, Record<string, Record<string, string | string[]>>> = {
  'possessed-lab': { 'oidc-pin-sub@aws_iam_role.ci_deploy': { repo: 'example-org/example-repo', branch: 'main' } },
};

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/**
 * The plan of a house after its minimal fix set, built through the engine: propose the fixes, apply the ops
 * to the raw resources, and write the changed attributes (and added resources) into the house `plan.json`.
 */
export function fixedHousePlan(house: string): InputFile {
  const plan = housePlan(house);
  const loaded = loadPlanScan({ label: plan.name, plan: plan.text, sourceFiles: houseTf(house) });
  if (!loaded.ok || loaded.remediation === null) throw new Error(`cannot load ${house}`);
  const ctx = loaded.remediation;
  const first = proposeFixes(ctx, { kind: 'fixSet' });
  const rows = FIX_VALUES[house] ?? {};
  const values: Record<string, Record<string, string | string[]>> = {};
  for (const p of first.proposals) {
    const row = rows[`${p.generator}@${p.target}`];
    if (row !== undefined) values[p.id] = row;
  }
  const fixPlan = proposeFixes(ctx, { kind: 'fixSet' }, values as ParameterValues);
  const patched = renderPatch(ctx, fixPlan).patched;

  const doc = JSON.parse(plan.text) as { planned_values: { root_module: { resources: Array<Record<string, Json>> } } };
  const resources = doc.planned_values.root_module.resources;
  const before = new Map(ctx.raw.map((r) => [r.address, r]));
  for (const r of patched) {
    const old = before.get(r.address);
    if (old === undefined) {
      resources.push({ address: r.address, mode: 'managed', type: r.awsType, name: r.address.split('.').slice(-1)[0] as string, values: r.attributes as unknown as Json });
      continue;
    }
    const entry = resources.find((x) => x.address === r.address);
    if (entry === undefined) continue;
    const target = (entry.values ?? {}) as { [key: string]: Json };
    for (const key of Object.keys(r.attributes)) {
      if (JSON.stringify(r.attributes[key]) !== JSON.stringify(old.attributes[key])) target[key] = r.attributes[key] as unknown as Json;
    }
    for (const key of Object.keys(old.attributes)) if (!(key in r.attributes)) delete target[key];
    entry.values = target;
  }
  return { name: `${house}/plan.fixed.json`, text: `${JSON.stringify(doc, null, 2)}\n` };
}

/** The demo diff (asylum vs asylum plus one extra door), built as `scripts/demo-pr.mjs --handwritten` builds it, with the head .tf. */
export function demoCases(): GoldenCase[] {
  const files = buildDemoFiles((rel) => readFileSync(join(REPO_ROOT, rel), 'utf8'));
  const head: InputFile = { name: 'demo/asylum-extra-door/plan.json', text: files.plan };
  const tf: InputFile = { name: 'demo/asylum-extra-door/main.tf', text: files.tf };
  const out: GoldenCase[] = [];
  for (const format of FORMATS) {
    const r = runDiff(housePlan('asylum'), head, [tf], { format, failOn: 'new-path', version: GOLDEN_VERSION });
    out.push({ path: `demo/diff.${ext(format)}`, stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode });
  }
  return out;
}
export function goldenCases(): GoldenCase[] {
  const out: GoldenCase[] = [];
  for (const house of HOUSES) {
    const plan = housePlan(house);
    const fixed = fixedHousePlan(house);
    for (const format of FORMATS) {
      for (const withTf of [false, true]) {
        const r = runScan(plan, withTf ? houseTf(house) : [], { format, failOn: 'never', top: 5, version: GOLDEN_VERSION });
        out.push({ path: `${house}/scan${withTf ? '.tf' : ''}.${ext(format)}`, stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode });
      }
      const same = runDiff(plan, plan, [], { format, failOn: 'new-path', version: GOLDEN_VERSION });
      out.push({ path: `${house}/diff-same.${ext(format)}`, stdout: same.stdout, stderr: same.stderr, exitCode: same.exitCode });
      const closed = runDiff(plan, fixed, [], { format, failOn: 'new-path', version: GOLDEN_VERSION });
      out.push({ path: `${house}/diff-fixed.${ext(format)}`, stdout: closed.stdout, stderr: closed.stderr, exitCode: closed.exitCode });
    }
  }
  return [...out, ...demoCases()];
}
