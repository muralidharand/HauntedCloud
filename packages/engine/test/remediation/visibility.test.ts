import { describe, expect, it } from 'vitest';
import { approveFixes, buildRemediationContext, proposeFixes, proposeVisibility, validateFixes, type FixPlan } from '../../src/remediation';
import { visibilityCandidates } from '../../src/remediation/fixes/visibility/select';
import { monitoringFor } from '../../src/remediation/residual';
import { contextFromRaw, loadHouse } from './helpers';

const MANOR_STEP = 'identity:aws_iam_role.web|data:aws_s3_bucket.customers';

function manor() {
  const house = loadHouse('manor');
  return { house, ctx: contextFromRaw(house.raw, house, house.requiredAccess, house.tf) };
}

describe('visibility fix: the Manor S3 read (end to end)', () => {
  const { ctx } = manor();
  const result = proposeVisibility(ctx, MANOR_STEP);

  it('the recommended plan edits the existing trail, needs no parameter and renders a diff on main.tf', () => {
    expect(result.reason).toBeUndefined();
    const plan = result.plans[0]!;
    expect(plan.selection).toEqual({ kind: 'visibility', key: MANOR_STEP });
    const p = plan.proposals[0]!;
    expect(p.generator).toBe('trail-data-events-s3');
    expect(p.target).toBe('aws_cloudtrail.main');
    expect(p.status).toBe('ready');
    expect(p.parameters).toEqual([]);
    expect(p.mode).toBe('diff');
    expect(p.text).toContain('+++ b/manor/main.tf');
    expect(p.text).toContain('+  event_selector {');
    expect(p.text).toContain('"arn:aws:s3:::');
    expect(p.text).toContain('AWS::S3::Object');
    expect(p.summary).toMatch(/does not alert anyone and does not stop it/);
  });

  it('a new trail is offered as an alternative and needs the log bucket (never invented)', () => {
    const alt = result.plans.find((pl) => pl.proposals[0]!.target === 'aws_cloudtrail.visibility_trail');
    expect(alt).toBeDefined();
    expect(alt!.proposals[0]!.status).toBe('needs-parameters');
    expect(alt!.proposals[0]!.parameters.map((x) => x.name)).toEqual(['s3_bucket_name']);
    expect(result.plans.indexOf(alt!)).toBeGreaterThan(0);
  });

  it('validation: silent steps 2 to 1, stealth drops, reachability and the attack paths do not change, no adds-edge', () => {
    const plan = result.plans[0]!;
    const { combined } = validateFixes(ctx, plan);
    expect(combined.flags).toEqual([]);
    expect(combined.status).toBe('ok');
    expect(combined.warnings).toEqual([]);
    expect(combined.detection.silentStepsBefore).toBe(2);
    expect(combined.detection.silentStepsAfter).toBe(1);
    const listed = combined.detection.listedPaths[0]!;
    expect(listed.stealthBefore).toBeCloseTo(2 / 3);
    expect(listed.stealthAfter).toBeCloseTo(1 / 3);
    expect(listed.stealthAfter).toBeLessThan(listed.stealthBefore);
    expect(combined.reachability.jewelsAfter).toEqual(combined.reachability.jewelsBefore);
    expect(combined.reachability.newlyReachable).toEqual([]);
    expect(combined.edges).toEqual({ removed: [], added: [] });
    expect(combined.minCut.before).toBe(combined.minCut.after);
    expect(combined.exposedSensitivity.before).toBe(combined.exposedSensitivity.after);
    expect(combined.blastRadius.before).toEqual(combined.blastRadius.after);
    expect(combined.listedPaths.removed).toEqual([]);
    expect(combined.listedPaths.added).toEqual([]);
    expect(approveFixes(plan, combined)).toEqual({ approved: true, overridden: false, overriddenFlags: [] });
  });

  it('after the fix the step is logged', () => {
    const house = loadHouse('manor');
    const plan = result.plans[0]!;
    const patchedCtx = buildPatched(plan);
    const step = patchedCtx.scan.attackPaths[0]!.steps[2]!;
    expect(step.logged).toBe(true);
    expect(patchedCtx.scan.detection.paths[0]!.firstLoggedStep).toBe(3);
    expect(house.scan.attackPaths[0]!.steps[2]!.logged).toBe(false);
  });

  function buildPatched(plan: FixPlan) {
    const { ops } = { ops: plan.proposals.flatMap((p) => p.ops) };
    const house = loadHouse('manor');
    // rescan through the public rescan helper
    return rescanWith(house, ops);
  }
});

import { applyOps } from '../../src/remediation';
import { mapAndLink } from '../../src/parsers/map-and-link';
import { scan, type Op } from '../../src/index';
function rescanWith(house: ReturnType<typeof loadHouse>, ops: Op[]) {
  const patched = applyOps(house.raw, ops);
  const mapped = mapAndLink(patched, house.mapOptions);
  return { scan: scan({ resources: mapped.resources, requiredAccess: house.requiredAccess }) };
}

describe('residual monitoring mitigation', () => {
  const detector = { address: 'aws_guardduty_detector.d', awsType: 'aws_guardduty_detector', attributes: { enable: true }, refs: {}, source: { file: 'plan.json', line: 0 } };
  const edgesOf = (ctx: ReturnType<typeof manor>['ctx'], from: string, to: string) => ctx.scan.graph.edges.filter((e) => e.from === from && e.to === to);

  it('logged: already recorded by the source; unknown: why it cannot be determined; silent: the visibility fix', () => {
    const house = loadHouse('asylum');
    const ctx = contextFromRaw(house.raw, house, house.requiredAccess, house.tf);
    const secret = ctx.scan.graph.edges.find((e) => e.kind === 'read' && e.to.startsWith('secret:'))!;
    expect(monitoringFor(ctx, edgesOf(ctx, secret.from, secret.to))).toEqual({ kind: 'monitoring', text: 'Already recorded by CloudTrail management events.', ref: 'detection-coverage', available: false });
    const runsAs = ctx.scan.graph.edges.find((e) => e.kind === 'runs-as')!;
    const unknown = monitoringFor(ctx, edgesOf(ctx, runsAs.from, runsAs.to));
    expect(unknown).toMatchObject({ ref: 'detection-coverage', available: false });
    expect(unknown.text).toMatch(/^Logging for this step cannot be determined from the plan \(AWS documentation does not say/);
    const m = manor();
    const silent = monitoringFor(m.ctx, edgesOf(m.ctx, 'identity:aws_iam_role.web', 'data:aws_s3_bucket.customers'));
    expect(silent).toMatchObject({ ref: 'trail-data-events-s3', available: true });
    expect(silent.proposalId).toMatch(/^fx-/);
  });

  it('GuardDuty alerts are added to the text and never change the state', () => {
    const house = loadHouse('asylum');
    const ctx = contextFromRaw([...house.raw, detector], house, house.requiredAccess, house.tf);
    const runsAs = ctx.scan.graph.edges.find((e) => e.kind === 'runs-as')!;
    const text = monitoringFor(ctx, edgesOf(ctx, runsAs.from, runsAs.to)).text;
    expect(text).toContain('GuardDuty may alert (UnauthorizedAccess:IAMUser/ResourceCredentialExfiltration).');
    expect(runsAs.logged).toBeNull();
  });
});

describe('visibility fix: not-silent and no-target', () => {
  it('a logged or unknown step gives not-silent and no plan', () => {
    const { ctx } = manor();
    expect(proposeVisibility(ctx, 'compute:aws_instance.web|identity:aws_iam_role.web')).toEqual({ key: 'compute:aws_instance.web|identity:aws_iam_role.web', reason: 'not-silent', plans: [] });
    expect(proposeVisibility(ctx, 'nonsense').reason).toBe('not-silent');
  });
  it('a visibility selection is never part of proposeFixes', () => {
    const { ctx } = manor();
    expect(() => proposeFixes(ctx, { kind: 'visibility', key: MANOR_STEP })).toThrow();
    const fixAll = proposeFixes(ctx, { kind: 'fixSet' });
    expect(fixAll.proposals.every((p) => !p.generator.startsWith('trail-') && p.generator !== 'flow-log-add')).toBe(true);
    expect(buildRemediationContext).toBeDefined();
  });
  it('is deterministic and does not mutate the context', () => {
    const { ctx } = manor();
    const before = JSON.stringify(ctx.raw);
    expect(proposeVisibility(ctx, MANOR_STEP)).toEqual(proposeVisibility(ctx, MANOR_STEP));
    expect(JSON.stringify(ctx.raw)).toBe(before);
  });
  it('the network step of the Manor can be made visible only with a flow log destination (a parameter)', () => {
    const { ctx } = manor();
    const candidates = visibilityCandidates(ctx, 'internet|compute:aws_instance.web').candidates;
    expect(candidates.map((c) => c.generator)).toEqual(['flow-log-add']);
    expect(candidates[0]!.draft.parameters.map((p) => p.name)).toEqual(['log_destination']);
  });
});
