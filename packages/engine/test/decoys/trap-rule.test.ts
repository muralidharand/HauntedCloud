import { describe, expect, it } from 'vitest';
import { proposeDecoys } from '../../src/decoys/propose';
import type { DecoySuggestion } from '../../src/decoys/suggestion-types';
import type { ParameterValues } from '../../src/remediation';
import { LAB_STEP, editTrail, labContext, removeTrails } from './helpers';

const one = (edit: Parameters<typeof labContext>[0], values: ParameterValues = {}): DecoySuggestion => {
  const [suggestion] = proposeDecoys(labContext(edit), LAB_STEP, values);
  if (suggestion === undefined) throw new Error('no suggestion');
  return suggestion;
};
const rejectedAsUnlogged = (s: DecoySuggestion): void => {
  expect(s.status).toBe('rejected');
  expect(s.reason).toBe('unlogged-trap');
  expect(s.text).toContain('A trap no log can see is no trap');
  expect(s.detectedAtStep).toBeNull();
  // A rejected proposal offers no patch and edits no trail.
  const proposal = s.plan.proposals[0];
  expect(proposal?.status).toBe('rejected');
  expect(proposal?.ops).toEqual([]);
  expect(proposal?.textPlan).toEqual([]);
};
const select = (readWrite: string, management = true) => editTrail({ event_selector: [{ read_write_type: readWrite, include_management_events: management }] });

describe('the trap rule: a trap no log can see is no trap', () => {
  it('accepts the lab trail as it is (single-region trail in the provider Region, management events)', () => {
    const s = one((r) => r);
    expect(s.status).toBe('ready');
    expect(s.detectedAtStep).toBe(4);
    expect(s.alertWired).toBe(true);
  });

  it('accepts a multi-region trail', () => {
    expect(one(editTrail({ is_multi_region_trail: true })).status).toBe('ready');
  });

  it('rejects a disabled trail, an organization trail, a trail in another Region and a trail without management events', () => {
    rejectedAsUnlogged(one(editTrail({ enable_logging: false })));
    rejectedAsUnlogged(one(editTrail({ is_organization_trail: true })));
    rejectedAsUnlogged(one(editTrail({ region: 'eu-west-1' })));
    rejectedAsUnlogged(one(select('All', false)));
  });

  it('REQUIRED: a trail that logs only write management events (WriteOnly) rejects the secret decoy, because GetSecretValue is a read event', () => {
    const rejected = one(select('WriteOnly'));
    rejectedAsUnlogged(rejected);
    expect(rejected.reason).toBe('unlogged-trap');
    expect(rejected.alertWired).toBe(false);
    expect(rejected.logging).toEqual({ trail: 'aws_cloudtrail.main', selector: 'none' });
    // The same plan with All (and with ReadOnly) records the read, so the decoy is ready.
    for (const readWrite of ['All', 'ReadOnly']) {
      const ready = one(select(readWrite));
      expect(ready.status, readWrite).toBe('ready');
      expect(ready.detectedAtStep, readWrite).toBe(4);
      expect(ready.alertWired, readWrite).toBe(true);
    }
  });

  it('never edits a trail, whatever its state', () => {
    for (const edit of [editTrail({}), select('WriteOnly'), select('ReadOnly'), editTrail({ enable_logging: false })]) {
      const proposal = one(edit).plan.proposals[0];
      expect(proposal?.ops.some((op) => 'address' in op && op.address.startsWith('aws_cloudtrail.main'))).toBe(false);
      expect(proposal?.ops.some((op) => op.op !== 'add-resource')).toBe(false);
    }
  });

  it('with no trail in the plan offers a minimal single-region trail and asks for the log bucket (needs-parameters)', () => {
    const draft = one(removeTrails);
    expect(draft.status).toBe('needs-parameters');
    expect(draft.logging).toEqual({ trail: 'new', selector: 'minimal-trail' });
    const proposal = draft.plan.proposals[0];
    const bucket = proposal?.parameters.find((p) => p.name === 's3_bucket_name');
    expect(bucket).toMatchObject({ required: true, kind: 's3-bucket-name', placeholder: '<TRAIL_BUCKET>' });
    expect(bucket?.value).toBeUndefined();
    expect(proposal?.text).toContain('<TRAIL_BUCKET>');
    // The proof already holds with the placeholder: the minimal trail records the read.
    expect(draft.detectedAtStep).toBe(4);
    const ready = one(removeTrails, { [proposal?.id ?? '']: { s3_bucket_name: 'example-decoy-trail-logs' } });
    expect(ready.status).toBe('ready');
    const trail = ready.plan.proposals[0]?.ops.find((op) => op.op === 'add-resource' && op.resource.awsType === 'aws_cloudtrail');
    expect(trail?.op === 'add-resource' ? trail.resource.attributes : undefined).toMatchObject({
      s3_bucket_name: 'example-decoy-trail-logs',
      is_multi_region_trail: false,
      include_global_service_events: false,
    });
    // No data events, no selectors: management events only (the default of a trail).
    expect(trail?.op === 'add-resource' ? Object.keys(trail.resource.attributes) : []).not.toContain('event_selector');
    expect(ready.detectedAtStep).toBe(4);
    expect(ready.alertWired).toBe(true);
  });

  it('rejects an invalid log bucket name and keeps asking', () => {
    const id = one(removeTrails).plan.proposals[0]?.id ?? '';
    const bad = one(removeTrails, { [id]: { s3_bucket_name: 'Not A Bucket' } });
    expect(bad.status).toBe('needs-parameters');
    expect(bad.plan.proposals[0]?.parameters.find((p) => p.name === 's3_bucket_name')?.error).toBeDefined();
  });
});
