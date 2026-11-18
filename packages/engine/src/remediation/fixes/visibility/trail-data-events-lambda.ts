import { dataEventsGenerator } from './data-events';

/** The Lambda invoke of a silent step: an `AWS::Lambda::Function` selector for the function. */
export const trailDataEventsLambda = dataEventsGenerator({
  id: 'trail-data-events-lambda',
  type: 'Lambda',
  awsType: 'aws_lambda_function',
  rowId: 'LAMBDA-INVOKE',
  noun: 'Lambda invokes',
  change: 'Add a Lambda data event selector for the function to a CloudTrail trail.',
  what: () => 'invokes of the function',
});
