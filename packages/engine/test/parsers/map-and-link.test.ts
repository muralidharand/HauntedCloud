import { describe, expect, it } from 'vitest';
import { mapAndLink, terraformPlanSource, type RawResource, type RawValue } from '../../src/index';
import { makePlan } from './plan-builder';

/**
 * Requirement 7.3: `mapAndLink` does not depend on the plan format. RawResource[] written by hand
 * give the same NormalizedResources as the equivalent plan, apart from `source`.
 */

const unknown = (ref: string, refs: string[]): RawValue => ({ unknown: true, ref, refs });
const raw = (awsType: string, name: string, attributes: Record<string, RawValue>, refs: Record<string, string[]> = {}): RawResource => ({
  address: `${awsType}.${name}`,
  awsType,
  attributes,
  refs,
  source: { file: 'hand-written.tf', line: 7 },
  providerRegion: 'us-east-1',
});

const TRUST = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'ec2.amazonaws.com' }, Action: 'sts:AssumeRole' }] });
const POLICY = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['s3:GetObject'], Resource: ['arn:aws:s3:::data-bucket/*'] }] });
const OPEN_INGRESS = [{ cidr_blocks: ['0.0.0.0/0'], ipv6_cidr_blocks: [], from_port: 80, to_port: 80, protocol: 'tcp', security_groups: [], self: false }];

/** The same small environment as a plan and as hand-written RawResources. */
function environment() {
  const plan = makePlan([
    { address: 'aws_iam_role.r', values: { name: 'r', assume_role_policy: TRUST } },
    {
      address: 'aws_iam_role_policy.r_s3',
      values: { name: 'r-s3', policy: POLICY },
      after_unknown: { role: true },
      expressions: { role: { references: ['aws_iam_role.r.id', 'aws_iam_role.r'] } },
    },
    { address: 'aws_iam_instance_profile.p', values: { name: 'p' }, after_unknown: { role: true }, expressions: { role: { references: ['aws_iam_role.r.name', 'aws_iam_role.r'] } } },
    { address: 'aws_security_group.web', values: { name: 'web', ingress: OPEN_INGRESS } },
    {
      address: 'aws_instance.i',
      values: { iam_instance_profile: 'p', associate_public_ip_address: true, metadata_options: [{ http_tokens: 'optional' }], tags: { Name: 'web' } },
      after_unknown: { vpc_security_group_ids: true },
      expressions: {
        iam_instance_profile: { references: ['aws_iam_instance_profile.p.name', 'aws_iam_instance_profile.p'] },
        vpc_security_group_ids: { references: ['aws_security_group.web.id', 'aws_security_group.web'] },
      },
    },
    { address: 'aws_s3_bucket.b', values: { bucket: 'data-bucket', tags: { data_classification: 'pii' } } },
  ]);

  const handMade: RawResource[] = [
    raw('aws_iam_role', 'r', { name: 'r', assume_role_policy: TRUST }),
    raw(
      'aws_iam_role_policy',
      'r_s3',
      { name: 'r-s3', policy: POLICY, role: unknown('aws_iam_role.r.id', ['aws_iam_role.r']) },
      { role: ['aws_iam_role.r'] },
    ),
    raw('aws_iam_instance_profile', 'p', { name: 'p', role: unknown('aws_iam_role.r.name', ['aws_iam_role.r']) }, { role: ['aws_iam_role.r'] }),
    raw('aws_security_group', 'web', { name: 'web', ingress: OPEN_INGRESS }),
    raw(
      'aws_instance',
      'i',
      {
        iam_instance_profile: 'p',
        associate_public_ip_address: true,
        metadata_options: [{ http_tokens: 'optional' }],
        tags: { Name: 'web' },
        vpc_security_group_ids: unknown('aws_security_group.web.id', ['aws_security_group.web']),
      },
      { iam_instance_profile: ['aws_iam_instance_profile.p'], vpc_security_group_ids: ['aws_security_group.web'] },
    ),
    raw('aws_s3_bucket', 'b', { bucket: 'data-bucket', tags: { data_classification: 'pii' } }),
  ];
  return { plan, handMade };
}

/** Replace every source location (a resource's `source` and each evidence file/line) with a constant. */
function withoutSource<T>(value: T): T {
  const walk = (v: unknown, key?: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (typeof v === 'object' && v !== null) {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v)) out[k] = walk((v as Record<string, unknown>)[k], k);
      if (key === 'source' || key === 'evidence') {
        if ('file' in out) out.file = '<source>';
        if ('line' in out) out.line = 0;
      }
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

describe('mapAndLink', () => {
  it('gives the same NormalizedResources as the equivalent plan, apart from source', () => {
    const { plan, handMade } = environment();
    const fromPlan = terraformPlanSource.load({ files: [{ name: 'plan.json', content: plan }] });
    const fromRaw = mapAndLink(handMade);
    expect(fromPlan.errors).toEqual([]);
    expect(fromRaw.errors).toEqual([]);
    expect(withoutSource(fromRaw.resources)).toEqual(withoutSource(fromPlan.resources));
    // And the source really was the only difference.
    expect(fromRaw.resources.find((r) => r.address === 'aws_instance.i')!.source).toEqual({ file: 'hand-written.tf', line: 7 });
    expect(fromPlan.resources.find((r) => r.address === 'aws_instance.i')!.source).toEqual({ file: 'plan.json', line: 0 });
  });

  it('derives real relationships from the hand-written resources (not an empty comparison)', () => {
    const { handMade } = environment();
    const { resources } = mapAndLink(handMade);
    const get = (a: string) => resources.find((r) => r.address === a)!;
    expect(get('aws_instance.i').relationships).toEqual([expect.objectContaining({ kind: 'runs-as', to: 'aws_iam_role.r', weight: 1 })]);
    expect(get('aws_instance.i').fromInternet).toEqual([expect.objectContaining({ kind: 'network' })]);
    expect(get('aws_iam_role.r').relationships).toEqual([expect.objectContaining({ kind: 'read', to: 'aws_s3_bucket.b' })]);
  });

  it('is independent of the order of the resources', () => {
    const { handMade } = environment();
    expect(mapAndLink([...handMade].reverse())).toEqual(mapAndLink(handMade));
  });

  it('uses the given source id in Diagnostics and reports unsupported types', () => {
    const { handMade } = environment();
    const result = mapAndLink([...handMade, raw('aws_sqs_queue', 'q', {})], { sourceId: 'my-loader' });
    expect(result.errors).toEqual([expect.objectContaining({ source: 'my-loader', severity: 'warning' })]);
    expect(result.skipped.unsupported).toEqual({ aws_sqs_queue: 1 });
  });

  it('handles no resources', () => {
    expect(mapAndLink([])).toEqual({
      resources: [],
      errors: [],
      skipped: { unsupported: {}, context: {} },
      edgeSources: new Map(),
      findingSources: new Map(),
    });
  });

  it('passes the accountId option to ARN synthesis', () => {
    const { handMade } = environment();
    const bucketPolicy = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'sts:AssumeRole', Resource: 'arn:aws:iam::111111111111:role/x' }, { Effect: 'Allow', Action: 'sts:AssumeRole', Resource: 'arn:aws:iam::222222222222:role/y' }] });
    const extra = [...handMade, raw('aws_iam_role_policy', 'two', { policy: bucketPolicy }, { role: ['aws_iam_role.r'] })];
    expect(mapAndLink(extra).errors.some((e) => e.message.includes('several account ids'))).toBe(true);
    expect(mapAndLink(extra, { accountId: '333333333333' }).errors.some((e) => e.message.includes('several account ids'))).toBe(false);
  });
});
