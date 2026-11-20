import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hopDistances, listCrownJewels, type SecurityGraph } from '../../src/index';
import {
  approveFixes,
  buildRemediationContext,
  proposeFixes,
  validateFixes,
  validationIsCurrent,
  type FixPlan,
  type ParameterValues,
  type RemediationContext,
} from '../../src/remediation';
import { answerKey, loadHouse, type LoadedHouse } from './helpers';

/**
 * The haunted houses prove the remediation loop end to end at the model level: propose the fix set, validate it
 * by re-scanning the patched RawResource attributes, approve it.
 *
 * Parameter values: a proposal uses the engine's suggestion when it has exactly one. The rows below are for the
 * proposals where the suggestion is not what the story needs. Each row says where its value comes from.
 */
const TEST_VALUES: Record<string, Record<string, Record<string, string | string[]>>> = {
  'possessed-lab': {
    // expected.json: "(for example repo:example-org/example-repo:ref:refs/heads/main)".
    'oidc-pin-sub@aws_iam_role.ci_deploy': { repo: 'example-org/example-repo', branch: 'main' },
  },
};

function valuesFor(house: string, plan: FixPlan): ParameterValues {
  const rows = TEST_VALUES[house] ?? {};
  const out: Record<string, Record<string, string | string[]>> = {};
  for (const proposal of plan.proposals) {
    const row = rows[`${proposal.generator}@${proposal.target}`];
    if (row !== undefined) out[proposal.id] = row;
  }
  return out;
}

function contextOf(loaded: LoadedHouse): RemediationContext {
  return buildRemediationContext({ raw: loaded.raw, edgeSources: loaded.edgeSources, findingSources: loaded.findingSources, mapOptions: loaded.mapOptions, scan: loaded.scan, sourceFiles: [loaded.tf] });
}

function fixSetOf(house: string) {
  const loaded = loadHouse(house);
  const ctx = contextOf(loaded);
  const first = proposeFixes(ctx, { kind: 'fixSet' });
  const plan = proposeFixes(ctx, { kind: 'fixSet' }, valuesFor(house, first));
  return { loaded, ctx, plan };
}

const HOUSE_DIR = fileURLToPath(new URL('../../../../fixtures/haunted-houses', import.meta.url));
const HOUSES = readdirSync(HOUSE_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();

describe('houses: the fix set, model level', () => {
  it('finds the three houses', () => {
    expect(HOUSES).toEqual(['asylum', 'manor', 'possessed-lab']);
  });

  it.each(['manor', 'asylum'])('%s: fix all closes every route with generated fixes only', (house) => {
    const { plan, ctx } = fixSetOf(house);
    expect(plan.residual).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.proposals.length).toBeGreaterThan(0);
    expect(plan.proposals.every((p) => p.status === 'ready')).toBe(true);

    const validation = validateFixes(ctx, plan).combined;
    expect(validation.flags).toEqual([]);
    expect(validation.reachability.jewelsAfter).toEqual([]);
    expect(validation.reachability.newlyReachable).toEqual([]);
    expect(validation.requiredAccess).toEqual({ intact: true, broken: [] });
    expect(validation.edges.added).toEqual([]);
    expect(validation.warnings).toEqual([]);
    expect(validationIsCurrent(plan, validation)).toBe(true);
    expect(approveFixes(plan, validation)).toEqual({ approved: true, overridden: false, overriddenFlags: [] });
  });

  it('manor: the suggestion is the one other bucket of the plan, and the app keeps reading it', () => {
    const { plan, loaded } = fixSetOf('manor');
    const proposal = plan.proposals[0];
    expect(plan.proposals).toHaveLength(1);
    expect(proposal?.generator).toBe('iam-scope-wildcard');
    const parameter = proposal?.parameters.find((p) => p.name === 'resources');
    expect(parameter?.value).toEqual(['arn:aws:s3:::manor-app-assets-example', 'arn:aws:s3:::manor-app-assets-example/*']);
    expect(parameter?.suggested).toBe(true);
    expect(loaded.requiredAccess).toEqual([{ from: 'identity:aws_iam_role.web', to: 'data:aws_s3_bucket.app_assets', kind: 'read' }]);
  });

  it('asylum: the demo fix is the PassRole fix on the fn role, prefilled with the one non-admin role', () => {
    const { plan } = fixSetOf('asylum');
    expect(plan.proposals).toHaveLength(1);
    expect(plan.proposals[0]).toMatchObject({ generator: 'iam-scope-passrole', target: 'aws_iam_role_policy.fn_escalate', rule: 'FC-6', status: 'ready' });
    expect(plan.proposals[0]?.parameters[0]?.value).toEqual(['arn:aws:iam::123456789012:role/asylum-fn-role']);
  });

  it('possessed-lab: two routes close; the lb -> ecs step stays as the only residual step, with mitigations', () => {
    const { plan, ctx, loaded } = fixSetOf('possessed-lab');
    expect(plan.residual.map((r) => r.key)).toEqual(['entry:aws_lb.web>compute:aws_ecs_service.legacy>network']);
    const residual = plan.residual[0];
    expect(residual).toMatchObject({ rule: 'FC-9', why: 'guidance' });
    // The rule's own fix text, then one entry for the vulnerability finding on the legacy service, then monitoring (the visibility fix for the silent lb to ecs step: a flow log) and decoy (the decoy secret on the task role, available).
    expect(residual?.mitigations.map((m) => [m.kind, m.ref, m.available])).toEqual([
      ['hardening', 'FC-9', false],
      ['hardening', 'patching', false],
      ['monitoring', 'flow-log-add', true],
      ['decoy', 'decoy-secret', true],
    ]);
    expect(plan.proposals.map((p) => p.generator).sort()).toEqual(['iam-scope-wildcard', 'oidc-pin-sub']);
    expect(plan.proposals.every((p) => p.status === 'ready')).toBe(true);

    const validation = validateFixes(ctx, plan).combined;
    expect(validation.flags).toEqual([]);
    expect(validation.requiredAccess.intact).toBe(true);
    expect(validation.reachability.newlyReachable).toEqual([]);

    // The jewels still reachable are exactly those reachable when only the other two fix set steps are cut.
    const key = answerKey('possessed-lab');
    const cut = new Set(key.minimalFixSet.filter((s) => s.kind !== 'network').map((s) => `${s.from}>${s.to}`));
    const graph: SecurityGraph = { ...loaded.scan.graph, edges: loaded.scan.graph.edges.filter((e) => !cut.has(`${e.from}>${e.to}`)) };
    const reach = hopDistances(graph);
    const expected = listCrownJewels(graph, loaded.scan.crownJewelPins).filter((id) => reach.has(id)).sort();
    expect(validation.reachability.jewelsAfter).toEqual(expected);
    expect(expected.length).toBeGreaterThan(0);
  });
});
