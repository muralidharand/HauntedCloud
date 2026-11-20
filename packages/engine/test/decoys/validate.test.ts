import { describe, expect, it } from 'vitest';
import { proposeDecoys } from '../../src/decoys/propose';
import { stage2 } from '../../src/decoys/proof';
import type { DecoySuggestion } from '../../src/decoys/suggestion-types';
import { approveFixes, proposeFixes, validateFixes, validationIsCurrent, type FixPlan, type RemediationContext } from '../../src/remediation';
import { planDigest } from '../../src/remediation/propose';
import { decoyMitigationFor } from '../../src/remediation/residual';
import type { Edge } from '../../src/index';
import { LAB_STEP, editTrail, labContext, removeTrails } from './helpers';
import { contextFromRaw, loadHouse } from '../remediation/helpers';

const suggestion = (ctx: RemediationContext, values = {}): DecoySuggestion => proposeDecoys(ctx, LAB_STEP, values)[0] as DecoySuggestion;
const validate = (ctx: RemediationContext, plan: FixPlan) => validateFixes(ctx, plan).combined;

describe('validation of a decoy plan (lab)', () => {
  const ctx = labContext();
  const s = suggestion(ctx);
  const v = validate(ctx, s.plan);

  it('is ok with no flag, and approves', () => {
    expect(v.status).toBe('ok');
    expect(v.flags).toEqual([]);
    expect(v.canApprove).toBe(true);
    expect(validationIsCurrent(s.plan, v)).toBe(true);
    expect(approveFixes(s.plan, v)).toEqual({ approved: true, overridden: false, overriddenFlags: [] });
  });

  it('changes no real metric: reachability, edges, min cut, exposed sensitivity, blast radius', () => {
    expect(v.reachability.jewelsAfter).toEqual(v.reachability.jewelsBefore);
    expect(v.reachability.jewelsClosed).toEqual([]);
    expect(v.reachability.newlyReachable).toEqual([]);
    expect(v.reachability.reachableAfter).toBe(v.reachability.reachableBefore);
    expect(v.edges).toEqual({ removed: [], added: [] }); // the decoy edge is reported in `decoy`, so `adds-edge` is not raised
    expect(v.warnings).not.toContain('adds-edge');
    expect(v.minCut.after).toBe(v.minCut.before);
    expect(v.exposedSensitivity.after).toBe(v.exposedSensitivity.before);
    expect(v.blastRadius.after).toEqual(v.blastRadius.before);
    expect(v.listedPaths.removed).toEqual([]);
    expect(v.listedPaths.added).toEqual([]);
  });

  it('carries the decoy block: what would be seen, and zero real change', () => {
    expect(v.decoy).toMatchObject({ kind: 'decoy-secret', holder: 'identity:aws_iam_role.task', touchStep: 4, detectedAtStep: 4, alertWired: true, realEdgesChanged: 0, realReachabilityChange: 0 });
    expect(v.decoy?.paths).toEqual(s.paths);
  });

  it('warns no-subscriber until an alert email is given', () => {
    expect(v.warnings).toContain('no-subscriber');
    const id = s.plan.proposals[0]?.id ?? '';
    const withEmail = suggestion(ctx, { [id]: { alertEmail: 'soc@example.com' } });
    expect(validate(ctx, withEmail.plan).warnings).not.toContain('no-subscriber');
  });

  it('is stale after any change of the plan', () => {
    const id = s.plan.proposals[0]?.id ?? '';
    const changed = suggestion(ctx, { [id]: { alertEmail: 'soc@example.com' } }).plan;
    expect(validationIsCurrent(changed, v)).toBe(false);
    expect(approveFixes(changed, v)).toMatchObject({ approved: false, reason: 'stale-validation' });
  });

  it('is deterministic', () => {
    expect(validate(ctx, s.plan)).toEqual(v);
  });

  it('flags a tampered patch that adds a real edge (decoy-changes-real), and no override can approve it', () => {
    const proposal = s.plan.proposals[0];
    if (proposal === undefined) throw new Error('no proposal');
    const tamper = {
      op: 'add-resource' as const,
      resource: {
        address: 'aws_iam_role_policy.tamper',
        awsType: 'aws_iam_role_policy',
        attributes: { name: 'tamper', policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 's3:GetObject', Resource: 'arn:aws:s3:::possessed-lab-customer-data-example/*' }] }) },
        refs: { role: ['aws_iam_role.task'] },
        source: { file: 'x.tf', line: 0 },
        providerRegion: 'us-east-1',
      },
    };
    const tampered: FixPlan = { ...s.plan, proposals: [{ ...proposal, ops: [...proposal.ops, tamper] }] };
    const withDigest: FixPlan = { ...tampered, digest: planDigest(tampered.proposals) };
    const result = validate(ctx, withDigest);
    expect(result.flags).toContain('decoy-changes-real');
    expect(result.decoy?.realEdgesChanged).toBeGreaterThan(0);
    expect(result.canApprove).toBe(false);
    expect(approveFixes(withDigest, result, { override: true })).toMatchObject({ approved: false, reason: 'flagged' });
  });

  it('a rejected suggestion cannot be validated into an approval (unlogged-trap flag, never overridable)', () => {
    const writeOnly = labContext(editTrail({ event_selector: [{ read_write_type: 'WriteOnly', include_management_events: true }] }));
    const rejected = suggestion(writeOnly);
    expect(rejected.status).toBe('rejected');
    const result = validate(writeOnly, rejected.plan);
    expect(result.flags).toEqual(['unlogged-trap']);
    expect(result.canApprove).toBe(false);
    expect(approveFixes(rejected.plan, result, { override: true })).toMatchObject({ approved: false, reason: 'flagged' });
    const collision = suggestion(ctx, { [s.plan.proposals[0]?.id ?? '']: { name: 'lab/prod/partner-keys' } });
    expect(validate(ctx, collision.plan).flags).toEqual(['invalid-patch']);
  });

  it('refuses to validate a plan that still needs a value', () => {
    const draft = suggestion(labContext(removeTrails));
    expect(draft.status).toBe('needs-parameters');
    expect(validate(labContext(removeTrails), draft.plan).flags).toEqual(['unresolved-parameters']);
  });
});

describe('stage 1 and stage 2 agree', () => {
  const variants: Array<[string, (r: ReturnType<typeof loadHouse>['raw']) => ReturnType<typeof loadHouse>['raw'], Record<string, string>]> = [
    ['the lab', (r) => r, {}],
    ['a multi-region trail', (r) => r.map((x) => (x.address === 'aws_cloudtrail.main' ? { ...x, attributes: { ...x.attributes, is_multi_region_trail: true } } : x)), {}],
    ['ReadOnly management events', (r) => r.map((x) => (x.address === 'aws_cloudtrail.main' ? { ...x, attributes: { ...x.attributes, event_selector: [{ read_write_type: 'ReadOnly', include_management_events: true }] } } : x)), {}],
    ['no trail and a log bucket', (r) => r.filter((x) => x.awsType !== 'aws_cloudtrail'), { s3_bucket_name: 'example-decoy-trail-logs' }],
    ['an alert email', (r) => r, { alertEmail: 'soc@example.com' }],
  ];
  for (const [name, edit, typed] of variants) {
    it(name, () => {
      const loaded = loadHouse('possessed-lab');
      const ctx = contextFromRaw(edit(loaded.raw.map((r) => structuredClone(r))), loaded, loaded.requiredAccess, loaded.tf);
      const first = suggestion(ctx);
      const id = first.plan.proposals[0]?.id ?? '';
      const s = suggestion(ctx, { [id]: typed });
      expect(s.status).toBe('ready');
      const proposal = s.plan.proposals[0];
      const two = stage2(ctx, proposal?.ops ?? [], s.decoyNode ?? '');
      const top = s.paths[0];
      expect(two.decoy?.route).toEqual(top?.decoyRoute);
      expect(two.decoy?.logged).toEqual(top?.loggedRoute);
      expect(two.decoy?.detectedAtStep).toBe(s.detectedAtStep);
      expect(two.decoy?.alertWired).toBe(s.alertWired);
      expect(two.decoy?.firstAlertedStep).toBe(s.detectedAtStep);
      // The validation (stage 2) reports the same per-path values as the listing (stage 1).
      expect(validate(ctx, s.plan).decoy?.paths).toEqual(s.paths);
    });
  }
});

describe('fix-all and the residual mitigation', () => {
  it('fix-all never contains a decoy proposal, in any house', () => {
    for (const house of ['manor', 'asylum', 'possessed-lab']) {
      const loaded = loadHouse(house);
      const ctx = contextFromRaw(loaded.raw, loaded, loaded.requiredAccess, loaded.tf);
      const plan = proposeFixes(ctx, { kind: 'fixSet' });
      expect([...plan.proposals, ...plan.hardening].some((p) => p.generator === 'decoy-secret' || p.rule === 'decoy')).toBe(false);
    }
  });

  it('the lab residual step names the decoy, with both steps', () => {
    const ctx = labContext();
    const plan = proposeFixes(ctx, { kind: 'fixSet' });
    const decoy = plan.residual[0]?.mitigations.find((m) => m.kind === 'decoy');
    expect(decoy).toMatchObject({
      kind: 'decoy',
      ref: 'decoy-secret',
      available: true,
      text: 'Place a decoy on this route: decoy-secret readable by aws_iam_role.task; it would be recorded at step 4 and raise an alarm at step 4.',
    });
    expect(decoy?.proposalId).toBe(suggestion(ctx).plan.proposals[0]?.id);
  });

  it('a rejected best suggestion gives its reason as text, not available', () => {
    const ctx = labContext(editTrail({ event_selector: [{ read_write_type: 'WriteOnly', include_management_events: true }] }));
    const decoy = proposeFixes(ctx, { kind: 'fixSet' }).residual[0]?.mitigations.find((m) => m.kind === 'decoy');
    expect(decoy?.available).toBe(false);
    expect(decoy?.ref).toBe('decoy');
    expect(decoy?.text).toContain('A trap no log can see is no trap');
    expect(decoy?.proposalId).toBeUndefined();
  });

  it('an unknown step gives no decoy and says so', () => {
    const ctx = labContext();
    const edge = { from: 'internet', to: 'data:x.y', kind: 'read' } as unknown as Edge;
    expect(decoyMitigationFor(ctx, [edge])).toMatchObject({ kind: 'decoy', available: false, ref: 'decoy' });
    expect(decoyMitigationFor(ctx, [])).toMatchObject({ available: false });
  });

  it('keeps the mitigation order hardening, monitoring, decoy', () => {
    const kinds = proposeFixes(labContext(), { kind: 'fixSet' }).residual[0]?.mitigations.map((m) => m.kind) ?? [];
    expect(kinds.indexOf('monitoring')).toBeLessThan(kinds.indexOf('decoy'));
    expect(kinds[kinds.length - 1]).toBe('decoy');
  });
});
