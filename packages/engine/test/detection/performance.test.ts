import { describe, expect, it } from 'vitest';
import { scan, type NormalizedResource } from '../../src/index';
import { selector } from './helpers';
import { cloudtrail, fromInternet, logging, rel, res } from './plan-helpers';

/** A generated plan of 500 resources with ten trails and twenty flow logs must scan inside the 3 second budget. */
function plan(): NormalizedResource[] {
  const out: NormalizedResource[] = [];
  const count = 157;
  for (let i = 0; i < count; i++) {
    const relationships = [rel(`aws_iam_role.r${i}`, 'runs-as')];
    if (i + 1 < count) relationships.push(rel(`aws_instance.n${i + 1}`, 'network'));
    out.push(
      res(`aws_instance.n${i}`, 'compute', 'ec2', {
        relationships,
        ...(i < 20 ? { fromInternet: fromInternet('network') } : {}),
        detection: { region: 'us-east-1', network: { vpc: `aws_vpc.v${i % 20}`, subnets: [`aws_subnet.s${i % 20}`] } },
      }),
      res(`aws_iam_role.r${i}`, 'identity', 'role', { relationships: [rel(`aws_s3_bucket.b${i}`, 'read'), rel(`aws_s3_bucket.b${(i + 7) % count}`, 'write')] }),
      res(`aws_s3_bucket.b${i}`, 'data', 's3', { ...(i % 5 === 0 ? { sensitivity: 0.9 } : {}), detection: { region: 'us-east-1', resourceName: `b${i}` } }),
    );
  }
  for (let i = 0; i < 10; i++) {
    out.push(cloudtrail(`aws_cloudtrail.t${i}`, { multiRegion: i % 2 === 0, dataSelectors: [selector({ type: 'S3', scope: { prefixes: [`arn:aws:s3:::b${i}/`] } })] }));
  }
  for (let i = 0; i < 20; i++) {
    out.push(logging(`aws_flow_log.f${i}`, 'flow-log', { logging: { kind: 'flow-log', scope: { vpc: `aws_vpc.v${i}` }, traffic: i % 3 === 0 ? 'REJECT' : 'ALL' } }));
  }
  return out;
}

describe('performance', () => {
  it('scans 500 resources with ten trails and twenty flow logs in under 3 seconds', () => {
    const resources = plan();
    expect(resources.length).toBeGreaterThanOrEqual(500);
    const started = performance.now();
    const result = scan({ resources });
    const ms = performance.now() - started;
    expect(result.attackPaths.length).toBeGreaterThan(0);
    expect(result.detection.edges).toHaveLength(result.graph.edges.length);
    expect(ms).toBeLessThan(3000);
  });
});
