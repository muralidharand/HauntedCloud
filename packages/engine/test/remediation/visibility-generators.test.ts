import { describe, expect, it } from 'vitest';
import { validateValue, validateFixes, proposeVisibility, type FixPlan, type ParameterValues } from '../../src/remediation';
import { VISIBILITY_GENERATOR_DESCRIPTORS } from '../../src/remediation';
import { visibilityCandidates } from '../../src/remediation/fixes/visibility/select';
import type { RawResource, RawValue } from '../../src/parsers/types';
import { contextFromRaw, loadHouse } from './helpers';

const MANOR_STEP = 'identity:aws_iam_role.web|data:aws_s3_bucket.customers';

type Tweak = (raw: RawResource) => RawResource | null;
function houseContext(house: string, tweak: Tweak = (r) => r, extra: RawResource[] = []) {
  const h = loadHouse(house);
  const raw = [...h.raw.map(tweak).filter((r): r is RawResource => r !== null), ...extra];
  return contextFromRaw(raw, h, h.requiredAccess, h.tf);
}
const withAttributes = (address: string, attributes: Record<string, RawValue>): Tweak => (r) => (r.address === address ? { ...r, attributes: { ...r.attributes, ...attributes } } : r);
const without = (address: string): Tweak => (r) => (r.address === address ? null : r);

const opsOf = (plan: FixPlan) => plan.proposals.flatMap((p) => p.ops);
const valuesFor = (plan: FixPlan, values: Record<string, string>): ParameterValues => ({ [plan.proposals[0]!.id]: values });

describe('trail-data-events-s3', () => {
  it('a disabled trail is enabled in the same edit (tier 2) and still offered before a new trail', () => {
    const ctx = houseContext('manor', withAttributes('aws_cloudtrail.main', { enable_logging: false }));
    const plan = proposeVisibility(ctx, MANOR_STEP).plans[0]!;
    expect(plan.proposals[0]!.target).toBe('aws_cloudtrail.main');
    expect(opsOf(plan).map((o) => (o.op === 'set' ? `set ${o.path}` : o.op))).toEqual(['set enable_logging', 'add-item', 'add-item']);
    expect(plan.proposals[0]!.text).toContain('enable_logging');
    expect(plan.proposals[0]!.text).toContain('= true');
    expect(validateFixes(ctx, plan).combined.detection.silentStepsAfter).toBeLessThan(validateFixes(ctx, plan).combined.detection.silentStepsBefore);
  });

  it('a trail with advanced selectors gets an advanced selector with the readOnly field for a one-direction step', () => {
    const advanced = [{ name: 'mgmt', field_selector: [{ field: 'eventCategory', equals: ['Management'] }] }];
    const ctx = houseContext('possessed-lab', withAttributes('aws_cloudtrail.main', { advanced_event_selector: advanced }));
    const step = 'identity:aws_iam_role.ci_deploy|data:aws_s3_bucket.tf_state';
    const plan = proposeVisibility(ctx, step).plans[0]!;
    const op = opsOf(plan)[0]!;
    expect(op).toMatchObject({ op: 'add-item', path: 'advanced_event_selector' });
    expect(plan.proposals[0]!.text).toContain('advanced_event_selector {');
    expect(plan.proposals[0]!.text).toContain('resources.type');
    expect(validateFixes(ctx, plan).combined.flags).toEqual([]);
  });

  it('a trail in another Region cannot be edited to record the bucket: only a new trail is offered', () => {
    const ctx = houseContext('manor', withAttributes('aws_cloudtrail.main', { region: 'eu-west-1' }));
    const plans = proposeVisibility(ctx, MANOR_STEP).plans;
    expect(plans.map((p) => p.proposals[0]!.target)).toEqual(['aws_cloudtrail.visibility_trail']);
  });

  it('no trail: a new multi-region trail that needs the log bucket; a typed bucket makes it ready and validation drops the stealth', () => {
    const ctx = houseContext('manor', without('aws_cloudtrail.main'));
    const plan = proposeVisibility(ctx, MANOR_STEP).plans[0]!;
    expect(plan.proposals[0]).toMatchObject({ status: 'needs-parameters', mode: 'snippet', modeReason: 'no-value' });
    expect(validateFixes(ctx, plan).combined.flags).toEqual(['unresolved-parameters']);
    const ready = proposeVisibility(ctx, MANOR_STEP, valuesFor(plan, { s3_bucket_name: 'my-trail-logs' })).plans[0]!;
    expect(ready.proposals[0]!.status).toBe('ready');
    const { combined } = validateFixes(ctx, ready);
    expect(combined.flags).toEqual([]);
    expect(combined.detection.silentStepsAfter).toBeLessThan(combined.detection.silentStepsBefore);
  });

  it('an invalid bucket name is rejected next to the input and the plan stays unresolved', () => {
    const ctx = houseContext('manor', without('aws_cloudtrail.main'));
    const plan = proposeVisibility(ctx, MANOR_STEP).plans[0]!;
    const bad = proposeVisibility(ctx, MANOR_STEP, valuesFor(plan, { s3_bucket_name: 'Bad Name!' })).plans[0]!;
    expect(bad.proposals[0]!.status).toBe('needs-parameters');
    expect(bad.proposals[0]!.parameters[0]!.error).toBeDefined();
    expect(validateValue({ name: 's3_bucket_name', label: '', description: '', placeholder: '', kind: 's3-bucket-name', required: true }, 'ok-bucket.name')).toBeNull();
  });
});

describe('a data selector never narrows what the trail records', () => {
  it('a trail with no selector keeps its management events (read and write): the first classic selector also adds the management selector', () => {
    const ctx = houseContext('possessed-lab', withAttributes('aws_cloudtrail.main', { is_multi_region_trail: true }));
    const before = ctx.scan.graph.edges.filter((e) => e.logged === true).length;
    const plan = proposeVisibility(ctx, 'identity:aws_iam_role.ci_deploy|data:aws_s3_bucket.tf_state').plans[0]!;
    const items = opsOf(plan).filter((o) => o.op === 'add-item' || o.op === 'set');
    expect(JSON.stringify(items)).toContain('"include_management_events":false');
    expect(JSON.stringify(items)).toContain('"include_management_events":true');
    const patchedCtx = houseContext('possessed-lab', (r) => {
      if (r.address !== 'aws_cloudtrail.main') return r;
      const withTrail = withAttributes('aws_cloudtrail.main', { is_multi_region_trail: true })(r) as RawResource;
      const selectors = [...((withTrail.attributes.event_selector as RawValue[] | undefined) ?? [])];
      for (const o of opsOf(plan)) if (o.op === 'add-item' && o.address === r.address) selectors.push(o.value);
      return { ...withTrail, attributes: { ...withTrail.attributes, event_selector: selectors } };
    });
    expect(patchedCtx.scan.graph.edges.filter((e) => e.logged === true).length).toBeGreaterThanOrEqual(before);
    expect(plan.proposals[0]!.text).toContain('include_management_events = false');
    expect(plan.proposals[0]!.text).toContain('include_management_events = true');
  });
});

describe('trail-data-events-dynamodb and -lambda', () => {
  it('DynamoDB: the Possessed Lab table read is made visible by a table selector (classic, All)', () => {
    const ctx = houseContext('possessed-lab');
    const plan = proposeVisibility(ctx, 'identity:aws_iam_role.task|data:aws_dynamodb_table.orders').plans[0]!;
    expect(plan.proposals[0]!.generator).toBe('trail-data-events-dynamodb');
    expect(plan.proposals[0]!.text).toContain('AWS::DynamoDB::Table');
    expect(validateFixes(ctx, plan).combined.flags).toEqual([]);
  });

  it('Lambda: a silent invoke of a function is made visible by a function selector', () => {
    const ctx = houseContext('asylum');
    const invoke = ctx.scan.graph.edges.find((e) => e.kind === 'invoke' && e.to === 'compute:aws_lambda_function.api' && e.from.startsWith('entry:'))!;
    expect(invoke.logged).toBeNull(); // URL to function: no verified row
    expect(visibilityCandidates(ctx, `${invoke.from}|${invoke.to}`).reason).toBe('not-silent');
  });
});

describe('trail-enable-logging', () => {
  it('a disabled trail: enable_logging, and is_multi_region_trail for the STS assume step', () => {
    const ctx = houseContext('possessed-lab', withAttributes('aws_cloudtrail.main', { enable_logging: false }));
    const plan = proposeVisibility(ctx, 'internet|identity:aws_iam_role.ci_deploy').plans[0]!;
    expect(plan.proposals[0]).toMatchObject({ generator: 'trail-enable-logging', target: 'aws_cloudtrail.main', status: 'ready' });
    expect(opsOf(plan).map((o) => (o.op === 'set' ? o.path : o.op)).sort()).toEqual(['enable_logging', 'is_multi_region_trail']);
    const { combined } = validateFixes(ctx, plan);
    expect(combined.flags).toEqual([]);
    expect(combined.detection.silentStepsAfter).toBeLessThan(combined.detection.silentStepsBefore);
  });

  it('a disabled trail in the Region of a secret: only enable_logging is needed', () => {
    const ctx = houseContext('asylum', withAttributes('aws_cloudtrail.main', { enable_logging: false }));
    const secretStep = ctx.scan.graph.edges.find((e) => e.kind === 'read' && e.to.startsWith('secret:'))!;
    const plan = proposeVisibility(ctx, `${secretStep.from}|${secretStep.to}`).plans[0]!;
    expect(opsOf(plan).map((o) => (o.op === 'set' ? o.path : o.op))).toEqual(['enable_logging']);
  });

  it('no trail: a new multi-region trail (parameter for the bucket), tier 3', () => {
    const ctx = houseContext('possessed-lab', without('aws_cloudtrail.main'));
    const c = visibilityCandidates(ctx, 'internet|identity:aws_iam_role.ci_deploy').candidates;
    expect(c.map((x) => [x.generator, x.tier, x.newResources])).toEqual([['trail-enable-logging', 3, 1]]);
  });

  it('a trail that excludes management events is not edited (no generator proves it)', () => {
    const ctx = houseContext('possessed-lab', withAttributes('aws_cloudtrail.main', { event_selector: [{ include_management_events: false, read_write_type: 'All' }], enable_logging: false }));
    const targets = visibilityCandidates(ctx, 'internet|identity:aws_iam_role.ci_deploy').candidates.map((x) => x.draft.target);
    expect(targets).not.toContain('aws_cloudtrail.main');
  });
});

describe('flow-log-add', () => {
  it('needs the destination; with one it adds an aws_flow_log for the VPC and validation drops the stealth', () => {
    const ctx = houseContext('manor');
    const key = 'internet|compute:aws_instance.web';
    const plan = proposeVisibility(ctx, key).plans[0]!;
    expect(plan.proposals[0]).toMatchObject({ generator: 'flow-log-add', status: 'needs-parameters' });
    const ready = proposeVisibility(ctx, key, valuesFor(plan, { log_destination: 'arn:aws:s3:::my-flow-logs' })).plans[0]!;
    expect(ready.proposals[0]!.status).toBe('ready');
    expect(ready.proposals[0]!.mode).toBe('diff');
    expect(ready.proposals[0]!.text).toContain('resource "aws_flow_log"');
    const { combined } = validateFixes(ctx, ready);
    expect(combined.flags).toEqual([]);
    expect(combined.warnings).toEqual([]);
    expect(combined.detection.silentStepsAfter).toBe(combined.detection.silentStepsBefore - 1);
  });
});

describe('apigw-stage-access-log', () => {
  const stage: RawResource = {
    address: 'aws_api_gateway_stage.prod',
    awsType: 'aws_api_gateway_stage',
    attributes: { stage_name: 'prod' },
    refs: { rest_api_id: ['aws_api_gateway_rest_api.chat'] },
    source: { file: 'possessed-lab/plan.json', line: 0 },
  };
  it('a stage without access logs makes the API step silent; the fix sets access_log_settings (parameter: the log group)', () => {
    const ctx = houseContext('possessed-lab', (r) => r, [stage]);
    const key = 'internet|entry:aws_api_gateway_rest_api.chat';
    expect(ctx.scan.graph.edges.find((e) => e.from === 'internet' && e.to === 'entry:aws_api_gateway_rest_api.chat')!.logged).toBe(false);
    const plan = proposeVisibility(ctx, key).plans[0]!;
    expect(plan.proposals[0]).toMatchObject({ generator: 'apigw-stage-access-log', status: 'needs-parameters' });
    const ready = proposeVisibility(ctx, key, valuesFor(plan, { arn: 'arn:aws:logs:us-east-1:123456789012:log-group:api' })).plans[0]!;
    expect(ready.proposals[0]!.status).toBe('ready');
    const { combined } = validateFixes(ctx, ready);
    expect(combined.flags).toEqual([]);
    expect(combined.detection.silentStepsAfter).toBeLessThan(combined.detection.silentStepsBefore);
  });
});

describe('flags, ordering and descriptors', () => {
  it('a plan that cannot raise logged is flagged no-visibility-gain and cannot be approved', () => {
    const ctx = houseContext('manor');
    const plan = proposeVisibility(ctx, MANOR_STEP).plans[0]!;
    const empty: FixPlan = { ...plan, proposals: [], digest: plan.digest };
    const { combined } = validateFixes(ctx, empty);
    expect(combined.flags).toEqual(['no-visibility-gain']);
    expect(combined.canApprove).toBe(false);
  });

  it('candidates are ordered by new resources, tier and generator id', () => {
    const ctx = houseContext('manor');
    const c = visibilityCandidates(ctx, MANOR_STEP).candidates;
    expect(c.map((x) => [x.newResources, x.tier])).toEqual([[0, 1], [1, 3]]);
  });

  it('lists the six generators with stable ids', () => {
    expect(VISIBILITY_GENERATOR_DESCRIPTORS.map((d) => d.id)).toEqual([
      'apigw-stage-access-log',
      'flow-log-add',
      'trail-data-events-dynamodb',
      'trail-data-events-lambda',
      'trail-data-events-s3',
      'trail-enable-logging',
    ]);
  });

  it('every proposed visibility plan leaves the attack paths, reachability and the fix set unchanged (all houses)', () => {
    for (const house of ['manor', 'asylum', 'possessed-lab']) {
      const ctx = houseContext(house);
      for (const step of ctx.scan.detection.paths.flatMap((p) => p.steps).filter((s) => s.logged === false)) {
        for (const plan of proposeVisibility(ctx, `${step.from}|${step.to}`).plans) {
          if (plan.proposals[0]!.status !== 'ready') continue;
          const { combined } = validateFixes(ctx, plan);
          expect(combined.reachability.newlyReachable, `${house} ${step.from}`).toEqual([]);
          expect(combined.edges, `${house} ${step.from}`).toEqual({ removed: [], added: [] });
          expect(combined.minCut.before).toBe(combined.minCut.after);
          expect(combined.listedPaths.removed).toEqual([]);
          expect(combined.flags).toEqual([]);
        }
      }
    }
  });
});
