import { dataEventsGenerator } from './data-events';

/** The DynamoDB item read or write of a silent step: an `AWS::DynamoDB::Table` selector for the table. */
export const trailDataEventsDynamodb = dataEventsGenerator({
  id: 'trail-data-events-dynamodb',
  type: 'DynamoDB',
  awsType: 'aws_dynamodb_table',
  rowId: 'DYNAMODB-ITEM',
  noun: 'DynamoDB item events',
  change: 'Add a DynamoDB data event selector for the table to a CloudTrail trail.',
  what: () => 'item reads and writes on the table',
});
