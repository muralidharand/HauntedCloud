import type { CloudTrailFacts, DataSelector } from '../../src/detection/facts-types';
import type { Trail } from '../../src/detection/cloudtrail';

export const trailFacts = (over: Partial<CloudTrailFacts> = {}): CloudTrailFacts => ({
  kind: 'cloudtrail',
  enabled: true,
  multiRegion: false,
  organization: false,
  globalServiceEvents: true,
  homeRegion: 'us-east-1',
  management: { included: true, readWrite: 'All', evaluable: true },
  dataSelectors: [],
  ...over,
});

export const trail = (over: Partial<CloudTrailFacts> = {}, address = 'aws_cloudtrail.main'): Trail => ({ address, facts: trailFacts(over) });

export const selector = (over: Partial<DataSelector> & Pick<DataSelector, 'type'>): DataSelector => ({
  scope: 'all',
  readWrite: 'All',
  evaluable: true,
  ...over,
});
