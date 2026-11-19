import { describe, expect, it } from 'vitest';
import { diffScans, type ChokeStep } from '../../src/index';
import { proposeFixes, rescanFixed, validateFixes, type FixPlan, type ParameterValues, type RemediationContext } from '../../src/remediation';
import { HOUSES, loadHouseScan } from './helpers';

/**
 * Remediation agreement (Requirement 2.10): for each house and its fix selections, the closed paths of
 * `diffScans(before, after)` equal the closed paths of `validateFixes`, and `newPaths` is empty unless the
 * validation has `opens-path`. Parameter values: the engine's own suggestion, plus the one value the
 * possessed lab story names (same row as houses-remediation.test.ts).
 */
const TEST_VALUES: Record<string, Record<string, Record<string, string | string[]>>> = {
  'possessed-lab': { 'oidc-pin-sub@aws_iam_role.ci_deploy': { repo: 'example-org/example-repo', branch: 'main' } },
};

function valuesFor(house: string, plan: FixPlan): ParameterValues {
  const rows = TEST_VALUES[house] ?? {};
  const out: Record<string, Record<string, string | string[]>> = {};
  for (const p of plan.proposals) {
    const row = rows[`${p.generator}@${p.target}`];
    if (row !== undefined) out[p.id] = row;
  }
  return out;
}

const key = (nodes: string[]): string => nodes.join('>');

function plansOf(house: string, ctx: RemediationContext): Array<{ name: string; plan: FixPlan }> {
  const selections: Array<{ name: string; selection: Parameters<typeof proposeFixes>[1] }> = [{ name: 'fixSet', selection: { kind: 'fixSet' } }];
  for (const step of ctx.scan.chokePoints.edges as ChokeStep[]) {
    selections.push({ name: `choke ${step.from}>${step.to}>${step.kind}`, selection: { kind: 'choke', key: `${step.from}>${step.to}>${step.kind}` } });
  }
  return selections.map(({ name, selection }) => {
    const first = proposeFixes(ctx, selection);
    return { name, plan: proposeFixes(ctx, selection, valuesFor(house, first)) };
  });
}

describe('diffScans agrees with remediation validation', () => {
  it.each(HOUSES)('%s: closed and new paths of the diff equal the validation', (house) => {
    const loaded = loadHouseScan(house);
    const ctx = loaded.remediation;
    if (ctx === null) throw new Error('no remediation context');
    const plans = plansOf(house, ctx);
    expect(plans.length).toBeGreaterThan(0);
    for (const { name, plan } of plans) {
      const re = rescanFixed(ctx, plan);
      if (!re.ok) continue; // plans with unresolved parameters or conflicts cannot be re-scanned
      const validation = validateFixes(ctx, plan).combined;
      const report = diffScans(ctx.scan, re.result);

      const closedByValidation = validation.listedPaths.removed.slice().sort();
      const closedByDiff = report.closedPaths.map((p) => p.key).sort();
      expect({ house, name, closed: closedByDiff }).toEqual({ house, name, closed: closedByValidation });

      if (!validation.flags.includes('opens-path')) {
        expect({ house, name, newPaths: report.newPaths.map((p) => p.key) }).toEqual({ house, name, newPaths: [] });
      }
      // sanity: before-paths all listed in the context scan
      expect(ctx.scan.attackPaths.map((p) => key(p.nodes))).toEqual(validation.listedPaths.before);
    }
  });
});
