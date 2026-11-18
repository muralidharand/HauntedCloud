/**
 * The verified mapping from edge kind to log source, and the GuardDuty alert rows
 * (.kiro/steering/detection-coverage.md, "Mapping table" and "Alerts"). The ONLY place these
 * rows are defined; `test/detection/mappings-sync.test.ts` keeps this file and the steering
 * tables identical. A row never proves more than its documentation: `proves` says which of `true`
 * and `false` the documentation supports, and `none` rows always yield `null`.
 *
 * First match wins. An edge that no row matches yields `null` with reason `unverified-mapping`.
 * Pure data and pure functions. No Node-only APIs.
 */
import type { Edge, Node } from '../graph/model';
import { INTERNET_ID } from '../graph/ids';
import type { SourceId } from './types';

export type Proves = 'both' | 'false-only' | 'none';

export interface MappingRow {
  /** Stable id, used in reasons and tests. */
  id: string;
  /** The first cell of the steering table, verbatim (kept in sync by a test). */
  edge: string;
  /** Kind, node type and subtype only: never ids. */
  match(edge: Edge, from: Node, to: Node): boolean;
  /** The log source that records the edge; null for a row that proves nothing. */
  source: SourceId | null;
  proves: Proves;
  /** ISO date of the verification with the AWS Documentation MCP server. */
  verifiedOn: string;
  /** docs.aws.amazon.com URLs; empty only for a row for which no page was found or that is a definition. */
  docs: readonly string[];
  /** Why a row proves less than both, when it does. */
  note?: string;
}

export interface AlertRow {
  id: string;
  edge: string;
  match(edge: Edge, from: Node, to: Node): boolean;
  /** GuardDuty finding family that may fire. */
  family: string;
  verifiedOn: string;
  docs: readonly string[];
}

const D = '2026-11-18';
const isKind = (edge: Edge, ...kinds: Edge['kind'][]): boolean => kinds.includes(edge.kind);
const isLambdaFunction = (n: Node): boolean => n.type === 'compute' && n.subtype === 'lambda';

export const MAPPING_ROWS: readonly MappingRow[] = Object.freeze([
  {
    id: 'NETWORK-FLOW',
    edge: '`network` into a compute, entry (load balancer) or data (RDS) node that sits in a VPC',
    match: (e, _f, t) => isKind(e, 'network') && (t.type === 'compute' || (t.type === 'entry' && t.subtype === 'load-balancer') || (t.type === 'data' && t.subtype === 'rds')),
    source: 'vpc-flow',
    proves: 'both',
    verifiedOn: D,
    docs: ['https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-basics.html'],
  },
  {
    id: 'APIGW-ACCESS',
    edge: '`invoke` from `internet` into an API Gateway REST API entry',
    match: (e, f, t) => isKind(e, 'invoke') && f.id === INTERNET_ID && t.type === 'entry' && t.subtype === 'api-gateway',
    source: 'apigw-access',
    proves: 'both',
    verifiedOn: D,
    docs: ['https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-access-logging.html'],
  },
  {
    id: 'LAMBDA-URL-ENTRY',
    edge: '`invoke` from `internet` into a Lambda function URL entry',
    match: (e, f, t) => isKind(e, 'invoke') && f.id === INTERNET_ID && t.type === 'entry' && t.subtype === 'lambda-url',
    source: 'cloudtrail-data',
    proves: 'false-only',
    verifiedOn: D,
    docs: ['https://docs.aws.amazon.com/lambda/latest/dg/urls-monitoring.html'],
    note: 'InvokeFunctionUrl is a data event, not logged by default; the docs do not say the AWS::Lambda::Function selector includes it',
  },
  {
    id: 'LAMBDA-INVOKE',
    edge: '`invoke` from an identity or compute into a Lambda function',
    match: (e, f, t) => isKind(e, 'invoke') && (f.type === 'identity' || f.type === 'compute') && isLambdaFunction(t),
    source: 'cloudtrail-data',
    proves: 'both',
    verifiedOn: D,
    docs: ['https://docs.aws.amazon.com/lambda/latest/dg/logging-using-cloudtrail.html'],
  },
  {
    id: 'LAMBDA-URL-TO-FUNCTION',
    edge: '`invoke` from a Lambda function URL entry into its function',
    match: (e, f, t) => isKind(e, 'invoke') && f.type === 'entry' && f.subtype === 'lambda-url' && isLambdaFunction(t),
    source: null,
    proves: 'none',
    verifiedOn: D,
    docs: ['https://docs.aws.amazon.com/lambda/latest/dg/urls-monitoring.html'],
    note: 'unclear whether a second event exists',
  },
  {
    id: 'S3-OBJECT',
    edge: '`read` / `write` S3 bucket',
    match: (e, _f, t) => isKind(e, 'read', 'write') && t.type === 'data' && t.subtype === 's3',
    source: 'cloudtrail-data',
    proves: 'both',
    verifiedOn: D,
    docs: [
      'https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-data-events-with-cloudtrail.html',
      'https://docs.aws.amazon.com/AmazonS3/latest/userguide/cloudtrail-logging-s3-info.html',
    ],
  },
  {
    id: 'DYNAMODB-ITEM',
    edge: '`read` / `write` DynamoDB table',
    match: (e, _f, t) => isKind(e, 'read', 'write') && t.type === 'data' && t.subtype === 'dynamodb',
    source: 'cloudtrail-data',
    proves: 'both',
    verifiedOn: D,
    docs: ['https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/logging-using-cloudtrail.html'],
  },
  {
    id: 'SECRET',
    edge: '`read` / `write` Secrets Manager secret',
    match: (e, _f, t) => isKind(e, 'read', 'write') && t.type === 'secret',
    source: 'cloudtrail-mgmt',
    proves: 'both',
    verifiedOn: D,
    docs: [
      'https://docs.aws.amazon.com/secretsmanager/latest/userguide/monitoring-cloudtrail.html',
      'https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-management-events-with-cloudtrail.html',
    ],
  },
  {
    id: 'ASSUME',
    edge: '`assume`',
    match: (e) => isKind(e, 'assume'),
    source: 'cloudtrail-mgmt',
    proves: 'both',
    verifiedOn: D,
    docs: [
      'https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html',
      'https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-concepts.html',
      'https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_temp_region-endpoints.html',
    ],
    note: 'STS regional-endpoint events are delivered only by the trail of that Region and the edge does not name the endpoint: only a multi-region trail proves true',
  },
  {
    id: 'ESCALATE',
    edge: '`escalate`',
    match: (e) => isKind(e, 'escalate'),
    source: 'cloudtrail-mgmt',
    proves: 'both',
    verifiedOn: D,
    docs: [
      'https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html',
      'https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-concepts.html',
    ],
    note: 'IAM events are global service events recorded in us-east-1: a single-region trail there with global service events on proves true',
  },
  {
    id: 'PASS-ROLE',
    edge: '`pass-role`',
    match: (e) => isKind(e, 'pass-role'),
    source: null,
    proves: 'none',
    verifiedOn: D,
    docs: ['https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html'],
    note: 'iam:PassRole is permission-only (no API call); the event is the consuming service call, which the edge does not name',
  },
  {
    id: 'RDS-DATA',
    edge: '`read` / `write` RDS data',
    match: (e, _f, t) => isKind(e, 'read', 'write') && t.type === 'data' && t.subtype === 'rds',
    source: null,
    proves: 'none',
    verifiedOn: D,
    docs: ['https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/logging-using-cloudtrail-data-api.html'],
    note: 'CloudTrail records RDS Data API calls only; queries over a database connection are not an API event',
  },
  {
    id: 'BEDROCK-AGENT',
    edge: '`invoke` / `prompt` into a Bedrock agent (both are an `InvokeAgent` call)',
    match: (e, _f, t) => isKind(e, 'invoke', 'prompt') && t.type === 'ai' && t.subtype === 'bedrock-agent',
    source: 'cloudtrail-data',
    proves: 'false-only',
    verifiedOn: D,
    docs: [
      'https://docs.aws.amazon.com/bedrock/latest/userguide/logging-using-cloudtrail.html',
      'https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html',
    ],
    note: 'InvokeAgent is a data event for AWS::Bedrock::AgentAlias, not logged by default; a selector matches alias ARNs and the plan has no alias to compare',
  },
  {
    id: 'RUNS-AS-EC2',
    edge: '`runs-as` from an EC2 instance (instance metadata credentials)',
    match: (e, f) => isKind(e, 'runs-as') && f.type === 'compute' && f.subtype === 'ec2',
    source: null,
    proves: 'none',
    verifiedOn: D,
    docs: ['https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-limitations.html'],
    note: 'flow logs do not capture traffic to 169.254.169.254; no verified page says whether CloudTrail records the retrieval',
  },
  {
    id: 'RUNS-AS-OTHER',
    edge: '`runs-as` from ECS or Lambda',
    match: (e, f) => isKind(e, 'runs-as') && f.type === 'compute' && f.subtype !== 'ec2',
    source: null,
    proves: 'none',
    verifiedOn: D,
    docs: [],
    note: 'no verified page',
  },
  {
    id: 'CREDENTIAL',
    edge: '`credential`',
    match: (e) => isKind(e, 'credential'),
    source: null,
    proves: 'none',
    verifiedOn: D,
    docs: [],
    note: 'the use of the credential is the next step, not this edge',
  },
] satisfies MappingRow[]);

const IAM_FINDINGS = 'https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_finding-types-iam.html';

export const ALERT_ROWS: readonly AlertRow[] = Object.freeze([
  {
    id: 'ALERT-RUNS-AS-EC2',
    edge: '`runs-as` from an EC2 instance',
    match: (e, f) => isKind(e, 'runs-as') && f.type === 'compute' && f.subtype === 'ec2',
    family: 'UnauthorizedAccess:IAMUser/InstanceCredentialExfiltration',
    verifiedOn: D,
    docs: [IAM_FINDINGS],
  },
  {
    id: 'ALERT-RUNS-AS-OTHER',
    edge: '`runs-as` from ECS or Lambda',
    match: (e, f) => isKind(e, 'runs-as') && f.type === 'compute' && f.subtype !== 'ec2',
    family: 'UnauthorizedAccess:IAMUser/ResourceCredentialExfiltration',
    verifiedOn: D,
    docs: [IAM_FINDINGS],
  },
  {
    id: 'ALERT-ESCALATE',
    edge: '`escalate`',
    match: (e) => isKind(e, 'escalate'),
    family: 'PrivilegeEscalation:IAMUser/AnomalousBehavior',
    verifiedOn: D,
    docs: [IAM_FINDINGS],
  },
] satisfies AlertRow[]);

/**
 * The `proves` guard: a row never proves more than its documentation. A `none` row always gives
 * `null`; a `false-only` row never gives `true` (it gives `null` instead).
 */
export function guardProves(row: MappingRow, verdict: boolean | null): { logged: boolean | null; unverified: boolean } {
  if (row.proves === 'none') return { logged: null, unverified: true };
  if (row.proves === 'false-only' && verdict === true) return { logged: null, unverified: true };
  return { logged: verdict, unverified: false };
}

/** The first row that matches an edge, or undefined (then the result is `null`, `unverified-mapping`). */
export function mappingRowFor(edge: Edge, from: Node, to: Node): MappingRow | undefined {
  return MAPPING_ROWS.find((row) => row.match(edge, from, to));
}

/** Every alert row that matches an edge. */
export function alertRowsFor(edge: Edge, from: Node, to: Node): AlertRow[] {
  return ALERT_ROWS.filter((row) => row.match(edge, from, to));
}
