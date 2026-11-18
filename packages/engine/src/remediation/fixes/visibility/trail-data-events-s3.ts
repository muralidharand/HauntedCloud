import { dataEventsGenerator } from './data-events';

/** The S3 object read or write of a silent step: an `AWS::S3::Object` selector for the bucket. */
export const trailDataEventsS3 = dataEventsGenerator({
  id: 'trail-data-events-s3',
  type: 'S3',
  awsType: 'aws_s3_bucket',
  rowId: 'S3-OBJECT',
  noun: 'S3 object events',
  change: 'Add an S3 data event selector for the bucket to a CloudTrail trail.',
  what: (kinds) => `S3 object ${kinds.includes('read') && kinds.includes('write') ? 'reads and writes' : kinds.includes('write') ? 'writes' : 'reads'} on the bucket`,
});
