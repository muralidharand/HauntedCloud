/**
 * Plain-language names of the log sources and reason codes (the engine uses them in residual
 * mitigation text; the analyst view has its own wording table keyed by the same ids).
 * No Node-only APIs.
 */
import type { Reason, SourceId } from './types';

export const SOURCE_LABELS: Readonly<Record<SourceId, string>> = {
  'cloudtrail-mgmt': 'CloudTrail management events',
  'cloudtrail-data': 'CloudTrail data events',
  'vpc-flow': 'VPC flow logs',
  'apigw-access': 'API Gateway access logs',
  'bedrock-invocation': 'Bedrock model invocation logging',
};

export const REASON_TEXT: Readonly<Record<Reason, string>> = {
  covered: 'a log in the plan records it',
  'no-source': 'no log in the plan records it',
  'source-disabled': 'the trail that could record it is disabled',
  'scope-mismatch': 'the logging in the plan does not cover this resource or direction',
  'region-unknown': 'the Region of the trail or of the resource is not stated in the plan',
  'unverified-mapping': 'AWS documentation does not say which log records this kind of step',
  'unknown-config': 'a logging setting in the plan is unknown or cannot be evaluated',
  'external-config': 'only a trail outside the plan (an organization trail) could record it',
};
