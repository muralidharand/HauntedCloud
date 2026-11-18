import fc from 'fast-check';
import type { CloudTrailFacts, DataSelector, FlowLogFacts, ResourceFacts, Tri } from '../../src/detection/facts-types';
import type { EdgeKind, NormalizedResource } from '../../src/index';
import { fromInternet, logging, rel, res } from '../detection/plan-helpers';

/** Plans for the detection properties: a random topology over typed resources plus random logging resources. */

const REGIONS = ['us-east-1', 'eu-west-1'] as const;
const arbTri: fc.Arbitrary<Tri> = fc.oneof({ weight: 6, arbitrary: fc.constant(true) }, { weight: 2, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant('unknown' as const) });
const arbReadWrite = fc.constantFrom('All', 'All', 'ReadOnly', 'WriteOnly', 'unknown' as const);

const BUCKETS = ['b0', 'b1'] as const;
const arbSelector: fc.Arbitrary<DataSelector> = fc.record({
  type: fc.constantFrom('S3', 'S3', 'Lambda', 'DynamoDB', 'BedrockAgentAlias' as const),
  scope: fc.oneof(
    fc.constant('all' as const),
    fc.constant('unknown' as const),
    fc.constantFrom(...BUCKETS).chain((b) => fc.constantFrom(...[`arn:aws:s3:::${b}`, `arn:aws:s3:::${b}/`, `arn:aws:s3:::${b}/x/`].map((prefix): DataSelector['scope'] => ({ prefixes: [prefix] })))),
  ),
  readWrite: arbReadWrite,
  evaluable: fc.boolean(),
});

export const arbTrail: fc.Arbitrary<CloudTrailFacts> = fc
  .record({
    enabled: arbTri,
    multiRegion: fc.oneof(arbTri, fc.constant(false)),
    organization: fc.oneof({ weight: 6, arbitrary: fc.constant(false as Tri) }, { weight: 1, arbitrary: arbTri }),
    globalServiceEvents: arbTri,
    homeRegion: fc.option(fc.constantFrom(...REGIONS), { nil: undefined }),
    management: fc.record({ included: arbTri, readWrite: arbReadWrite, evaluable: fc.boolean() }),
    dataSelectors: fc.oneof({ weight: 6, arbitrary: fc.array(arbSelector, { maxLength: 3 }) }, { weight: 1, arbitrary: fc.constant('unknown' as const) }),
  })
  .map((r): CloudTrailFacts => {
    const facts: CloudTrailFacts = { kind: 'cloudtrail', ...r };
    if (r.homeRegion === undefined) delete facts.homeRegion;
    return facts;
  });

export const arbFlowLog: fc.Arbitrary<FlowLogFacts> = fc.record({
  kind: fc.constant('flow-log' as const),
  scope: fc.oneof(
    fc.constantFrom({ vpc: 'aws_vpc.v0' }, { vpc: 'aws_vpc.v1' }, { subnet: 'aws_subnet.s0' }, { subnet: 'aws_subnet.s1' }),
    fc.constantFrom('interface' as const, 'unknown' as const),
  ),
  traffic: fc.constantFrom('ACCEPT', 'REJECT', 'ALL', 'unknown' as const),
});

const arbNetwork: fc.Arbitrary<ResourceFacts['network']> = fc.oneof(
  fc.constant('unknown' as const),
  fc.constant(undefined),
  fc.constantFrom(...[{ vpc: 'aws_vpc.v0', subnets: ['aws_subnet.s0'] }, { vpc: 'aws_vpc.v1', subnets: ['aws_subnet.s1'] }, { subnets: ['aws_subnet.s0'] }].map((n): NonNullable<ResourceFacts['network']> => n)),
);

const KINDS_BY_SHAPE: Readonly<Record<string, readonly EdgeKind[]>> = {
  'compute>identity': ['runs-as'],
  'identity>identity': ['assume', 'escalate', 'pass-role'],
  'identity>data': ['read', 'write'],
  'identity>secret': ['read', 'write'],
  'secret>data': ['credential'],
  'identity>compute': ['invoke'],
  'entry>compute': ['invoke', 'network'],
  'compute>compute': ['network'],
};

/** The nodes of a plan and the relationships among them (always valid targets). */
const arbTopology: fc.Arbitrary<NormalizedResource[]> = fc
  .record({
    computes: fc.integer({ min: 1, max: 3 }),
    roles: fc.integer({ min: 1, max: 3 }),
    buckets: fc.integer({ min: 1, max: 2 }),
    secret: fc.boolean(),
    tables: fc.integer({ min: 0, max: 1 }),
    urlEntry: fc.boolean(),
    seed: fc.array(fc.nat(1000), { minLength: 60, maxLength: 60 }),
    regions: fc.array(fc.option(fc.constantFrom(...REGIONS), { nil: undefined }), { minLength: 12, maxLength: 12 }),
    networks: fc.array(arbNetwork, { minLength: 3, maxLength: 3 }),
    internetKind: fc.constantFrom<EdgeKind>('network', 'assume'),
  })
  .map((c) => {
    let cursor = 0;
    const pick = (n: number): number => (c.seed[cursor++ % c.seed.length] as number) % n;
    let regionCursor = 0;
    const region = (): { region?: string } => {
      const r = c.regions[regionCursor++ % c.regions.length];
      return r === undefined ? {} : { region: r };
    };
    const addr = (prefix: string, i: number): string => `${prefix}.n${i}`;
    const computes = Array.from({ length: c.computes }, (_, i) => addr('aws_instance', i));
    const roles = Array.from({ length: c.roles }, (_, i) => addr('aws_iam_role', i));
    const buckets = Array.from({ length: c.buckets }, (_, i) => `aws_s3_bucket.b${i}`);
    const tables = Array.from({ length: c.tables }, (_, i) => addr('aws_dynamodb_table', i));
    const secrets = c.secret ? ['aws_secretsmanager_secret.s0'] : [];
    const out: NormalizedResource[] = [];
    const link = (kinds: readonly EdgeKind[], targets: readonly string[]): ReturnType<typeof rel>[] => {
      const rels: ReturnType<typeof rel>[] = [];
      for (const t of targets) for (const k of kinds) if (pick(3) === 0) rels.push(rel(t, k));
      return rels;
    };
    computes.forEach((a, i) => {
      const relationships = [...link(KINDS_BY_SHAPE['compute>identity']!, roles), ...link(KINDS_BY_SHAPE['compute>compute']!, computes.filter((x) => x !== a))];
      out.push(res(a, 'compute', 'ec2', { relationships, ...(i === 0 ? { fromInternet: fromInternet('network') } : {}), detection: { ...region(), ...(c.networks[i] === undefined ? {} : { network: c.networks[i] }) } }));
    });
    roles.forEach((a, i) => {
      const relationships = [
        ...link(KINDS_BY_SHAPE['identity>identity']!, roles.filter((x) => x !== a)),
        ...link(KINDS_BY_SHAPE['identity>data']!, [...buckets, ...tables]),
        ...link(KINDS_BY_SHAPE['identity>secret']!, secrets),
      ];
      out.push(res(a, 'identity', 'role', { relationships, ...(i === 0 && c.internetKind === 'assume' ? { fromInternet: fromInternet('assume') } : {}) }));
    });
    buckets.forEach((a, i) => out.push(res(a, 'data', 's3', { sensitivity: 0.9, detection: { ...region(), resourceName: `b${i}` } })));
    tables.forEach((a, i) => out.push(res(a, 'data', 'dynamodb', { sensitivity: 0.9, detection: { ...region(), resourceName: `n${i}` } })));
    secrets.forEach((a) => out.push(res(a, 'secret', 'secrets-manager', { relationships: link(KINDS_BY_SHAPE['secret>data']!, buckets), detection: region() })));
    if (c.urlEntry) out.push(res('aws_lambda_function_url.u', 'entry', 'lambda-url', { fromInternet: fromInternet('invoke'), relationships: [rel(computes[0] as string, 'invoke')] }));
    return out;
  });

/** A logging resource of a random kind. */
export const arbLoggingResource = (index: number): fc.Arbitrary<NormalizedResource> =>
  fc.oneof(
    arbTrail.map((t) => logging(`aws_cloudtrail.t${index}`, 'cloudtrail', { logging: t })),
    arbFlowLog.map((f) => logging(`aws_flow_log.f${index}`, 'flow-log', { logging: f })),
    arbTri.map((enabled) => logging(`aws_guardduty_detector.d${index}`, 'guardduty', { logging: { kind: 'guardduty', enabled } })),
    fc.constant(logging(`aws_bedrock_model_invocation_logging_configuration.b${index}`, 'bedrock-invocation', { logging: { kind: 'bedrock-invocation', enabled: true } })),
  );

export interface DetectionCase {
  base: NormalizedResource[];
  logs: NormalizedResource[];
  extra: NormalizedResource;
}

export const arbDetectionCase: fc.Arbitrary<DetectionCase> = fc.record({
  base: arbTopology,
  logs: fc.array(fc.nat(100), { maxLength: 4 }).chain((ns) => (ns.length === 0 ? fc.constant([] as NormalizedResource[]) : fc.tuple(...ns.map((_, i) => arbLoggingResource(i))))),
  extra: arbLoggingResource(99),
});

/** The same resources in another order, with the nested logging lists shuffled. */
export function arbShuffled(resources: readonly NormalizedResource[]): fc.Arbitrary<NormalizedResource[]> {
  return fc.shuffledSubarray([...resources], { minLength: resources.length, maxLength: resources.length }).chain((list) =>
    fc.tuple(...list.map((r) => shuffledFacts(r))),
  );
}

function shuffledFacts(r: NormalizedResource): fc.Arbitrary<NormalizedResource> {
  const logging = r.detection?.logging;
  if (logging?.kind === 'cloudtrail' && Array.isArray(logging.dataSelectors)) {
    const selectors = logging.dataSelectors;
    return fc.shuffledSubarray([...selectors], { minLength: selectors.length, maxLength: selectors.length }).map((s) => ({ ...r, detection: { ...r.detection, logging: { ...logging, dataSelectors: s } } }));
  }
  return fc.constant(r);
}
