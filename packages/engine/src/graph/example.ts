/**
 * Tiny in-code example used by tests and later specs:
 * internet -> load balancer -> EC2 -> role -> S3 bucket.
 * Fake names only; no real secrets.
 */
import { buildGraph, type BuildResult } from './builder';
import { networkEdge } from './edges/network';
import { readEdge } from './edges/read';
import { runsAsEdge } from './edges/runs-as';
import type { NormalizedResource } from './model';

const FILE = 'fixtures/example/main.tf';
const at = (line: number, statement: string) => ({ file: FILE, line, statement });

export const exampleResources: NormalizedResource[] = [
  {
    address: 'aws_lb.front',
    type: 'entry',
    subtype: 'aws_lb',
    name: 'front',
    source: { file: FILE, line: 1 },
    exposure: 1,
    fromInternet: [{ kind: 'network', evidence: at(3, 'internal = false') }],
    relationships: [networkEdge('aws_instance.web', at(8, 'target_id = aws_instance.web.id'))],
  },
  {
    address: 'aws_instance.web',
    type: 'compute',
    subtype: 'aws_instance',
    name: 'web',
    source: { file: FILE, line: 12 },
    relationships: [
      runsAsEdge('aws_iam_role.web', at(15, 'iam_instance_profile = aws_iam_instance_profile.web.name'), 'v1'),
    ],
  },
  {
    address: 'aws_iam_role.web',
    type: 'identity',
    subtype: 'aws_iam_role',
    name: 'web',
    source: { file: FILE, line: 20 },
    relationships: [readEdge('aws_s3_bucket.customers', at(26, 'Action = ["s3:GetObject"]'))],
  },
  {
    address: 'aws_s3_bucket.customers',
    type: 'data',
    subtype: 'aws_s3_bucket',
    name: 'customers',
    source: { file: FILE, line: 32 },
    sensitivity: 0.9,
  },
];

export function buildExampleGraph(): BuildResult {
  return buildGraph(exampleResources);
}
