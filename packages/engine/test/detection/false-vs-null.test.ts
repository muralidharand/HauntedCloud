import { describe, expect, it } from 'vitest';
import { cloudtrailData, cloudtrailManagement } from '../../src/detection/cloudtrail';
import { flowLogVerdict } from '../../src/detection/flow-log';
import { guardProves, MAPPING_ROWS } from '../../src/detection/mappings';
import { selector, trail } from './helpers';

/** The examples of "false versus null" in .kiro/steering/detection-coverage.md. */
describe('false versus null', () => {
  it('a network step with no aws_flow_log in the plan is false', () => {
    expect(flowLogVerdict([], { vpc: 'aws_vpc.main', subnets: ['aws_subnet.public'] }).logged).toBe(false);
  });
  it('an S3 object read with a trail that has no data events is false', () => {
    expect(cloudtrailData([trail()], { type: 'S3', name: 'customers', direction: 'read', region: 'us-east-1' }).logged).toBe(false);
  });
  it('an S3 object read with no trail at all is false (the plan is complete for the kind)', () => {
    expect(cloudtrailData([], { type: 'S3', name: 'customers', direction: 'read', region: 'us-east-1' }).logged).toBe(false);
  });
  it('an unverified row is null, whatever the plan holds', () => {
    for (const row of MAPPING_ROWS.filter((r) => r.proves === 'none')) {
      for (const verdict of [true, false, null] as const) expect(guardProves(row, verdict).logged, row.id).toBeNull();
    }
  });
  it('a row that proves false only turns a true verdict into null', () => {
    const row = MAPPING_ROWS.find((r) => r.id === 'LAMBDA-URL-ENTRY')!;
    expect(guardProves(row, true).logged).toBeNull();
    expect(guardProves(row, false).logged).toBe(false);
  });
  it('an Unknown attribute never gives false for the edges it might cover', () => {
    expect(cloudtrailData([trail({ enabled: 'unknown' })], { type: 'S3', name: 'b', direction: 'read', region: 'us-east-1' }).logged).toBeNull();
    expect(cloudtrailData([trail({ dataSelectors: 'unknown' })], { type: 'S3', name: 'b', direction: 'read', region: 'us-east-1' }).logged).toBeNull();
    expect(cloudtrailData([trail({ dataSelectors: [selector({ type: 'S3', scope: 'unknown' })] })], { type: 'S3', name: 'b', direction: 'read', region: 'us-east-1' }).logged).toBeNull();
    expect(cloudtrailManagement([trail({ multiRegion: 'unknown' })], { scope: 'iam', direction: 'either' }).logged).toBeNull();
  });
  it('a trail outside the plan is null, not false', () => {
    expect(cloudtrailManagement([trail({ organization: true })], { scope: 'regional', direction: 'read', region: 'us-east-1' }).logged).toBeNull();
  });
  it('a single-region trail never gives false for IAM or STS unless the absence rules apply', () => {
    for (const region of ['us-east-1', 'eu-west-1', undefined]) {
      for (const global of [true, false, 'unknown'] as const) {
        const t = [trail({ homeRegion: region, globalServiceEvents: global })];
        expect(cloudtrailManagement(t, { scope: 'iam', direction: 'either' }).logged, `iam ${region} ${global}`).not.toBe(false);
        expect(cloudtrailManagement(t, { scope: 'sts', direction: 'either' }).logged, `sts ${region} ${global}`).not.toBe(false);
      }
    }
  });
});
