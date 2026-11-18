import { buildGraph, type EdgeKind, type NormalizedResource, type NodeType } from '../../src/index';
import type { ResourceFacts } from '../../src/detection/facts-types';
import { trailFacts } from './helpers';

const ev = (statement: string) => ({ file: 'main.tf', line: 1, statement });

export const res = (
  address: string,
  type: Exclude<NodeType, 'internet'>,
  subtype: string,
  over: Partial<NormalizedResource> = {},
): NormalizedResource => ({
  address,
  type,
  subtype,
  name: address,
  source: { file: 'main.tf', line: 1 },
  relationships: [],
  fromInternet: [],
  ...over,
});

export const rel = (to: string, kind: EdgeKind) => ({ to, kind, evidence: ev(`${kind} ${to}`) });
export const fromInternet = (kind: EdgeKind) => [{ kind, evidence: ev(`internet ${kind}`) }];

export const logging = (address: string, subtype: string, facts: ResourceFacts): NormalizedResource =>
  res(address, 'logging', subtype, { detection: facts });

export const cloudtrail = (address = 'aws_cloudtrail.main', over: Parameters<typeof trailFacts>[0] = {}): NormalizedResource =>
  logging(address, 'cloudtrail', { logging: trailFacts(over) });

/** The Manor shape: internet -network-> web -runs-as-> role -read-> bucket. */
export function manorLike(extra: NormalizedResource[] = []): NormalizedResource[] {
  return [
    res('aws_instance.web', 'compute', 'ec2', {
      fromInternet: fromInternet('network'),
      relationships: [rel('aws_iam_role.web', 'runs-as')],
      detection: { region: 'us-east-1', network: { vpc: 'aws_vpc.main', subnets: ['aws_subnet.public'] } },
    }),
    res('aws_iam_role.web', 'identity', 'role', { relationships: [rel('aws_s3_bucket.customers', 'read')] }),
    res('aws_s3_bucket.customers', 'data', 's3', { sensitivity: 0.9, detection: { region: 'us-east-1', resourceName: 'customers' } }),
    ...extra,
  ];
}

export const graphOf = (resources: NormalizedResource[]) => buildGraph(resources).graph;
