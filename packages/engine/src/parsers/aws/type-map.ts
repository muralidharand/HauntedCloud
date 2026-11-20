/**
 * AWS resource type -> graph vocabulary. The ONLY place this mapping is defined
 * (see .kiro/steering/iac-parsing.md, "Single-definition modules").
 *
 * Roles:
 *  - node:      becomes a graph node (type + subtype).
 *  - satellite: folded into another resource or into relationships; no node of its own.
 *  - context:   infrastructure plumbing, skipped silently (counted, never warned about).
 * Anything else is unsupported: skipped with one warning per type.
 *
 * Types needed only by later/optional work (managed policies, users, S3 policy parts,
 * KMS, GuardDuty, flow logs, API Gateway v2, ...) are added here when they are implemented.
 */
import type { NodeType } from '../../graph/model';

export type SupportedNodeType = Exclude<NodeType, 'internet'>;

export interface NodeTypeInfo {
  role: 'node';
  type: SupportedNodeType;
  subtype: string;
}

export interface SatelliteTypeInfo {
  role: 'satellite';
  /** What it is folded into, for documentation and the mapper: the owner type and the attribute that references it. */
  owner?: { awsType: string; path: string };
}

export interface ContextTypeInfo {
  role: 'context';
}

export type TypeInfo = NodeTypeInfo | SatelliteTypeInfo | ContextTypeInfo;

const node = (type: SupportedNodeType, subtype: string): NodeTypeInfo => ({ role: 'node', type, subtype });
const satellite = (owner?: SatelliteTypeInfo['owner']): SatelliteTypeInfo => (owner ? { role: 'satellite', owner } : { role: 'satellite' });
const context: ContextTypeInfo = { role: 'context' };

export const AWS_TYPES: Readonly<Record<string, TypeInfo>> = Object.freeze({
  // Compute
  aws_instance: node('compute', 'ec2'),
  aws_lambda_function: node('compute', 'lambda'),
  aws_ecs_service: node('compute', 'ecs-service'),

  // Entry points
  aws_lb: node('entry', 'load-balancer'),
  aws_api_gateway_rest_api: node('entry', 'api-gateway'),
  aws_lambda_function_url: node('entry', 'lambda-url'),

  // Identity and policy
  aws_iam_role: node('identity', 'role'),
  aws_iam_instance_profile: node('identity', 'instance-profile'),
  aws_iam_openid_connect_provider: node('identity', 'oidc-provider'),
  aws_iam_user: node('identity', 'user'),
  aws_iam_role_policy: node('policy', 'inline'),
  aws_iam_policy: node('policy', 'managed'),

  // Data, secrets, AI, logging
  aws_s3_bucket: node('data', 's3'),
  aws_db_instance: node('data', 'rds'),
  aws_dynamodb_table: node('data', 'dynamodb'),
  aws_secretsmanager_secret: node('secret', 'secrets-manager'),
  aws_bedrockagent_agent: node('ai', 'bedrock-agent'),
  aws_cloudtrail: node('logging', 'cloudtrail'),
  aws_guardduty_detector: node('logging', 'guardduty'),
  aws_flow_log: node('logging', 'flow-log'),
  aws_bedrock_model_invocation_logging_configuration: node('logging', 'bedrock-invocation'),
  // Alert routes (lantern-traps): facts only, no edges
  aws_cloudwatch_event_rule: node('logging', 'alert-route'),
  aws_sns_topic: node('logging', 'alert-route'),
  aws_sns_topic_policy: node('logging', 'alert-route'),

  // Satellites: folded, no node
  aws_security_group: satellite(),
  aws_security_group_rule: satellite({ awsType: 'aws_security_group', path: 'security_group_id' }),
  aws_vpc_security_group_ingress_rule: satellite({ awsType: 'aws_security_group', path: 'security_group_id' }),
  aws_s3_bucket_acl: satellite({ awsType: 'aws_s3_bucket', path: 'bucket' }),
  aws_s3_bucket_policy: satellite({ awsType: 'aws_s3_bucket', path: 'bucket' }),
  aws_s3_bucket_public_access_block: satellite({ awsType: 'aws_s3_bucket', path: 'bucket' }),
  aws_iam_role_policy_attachment: satellite({ awsType: 'aws_iam_role', path: 'role' }),
  aws_iam_user_policy_attachment: satellite({ awsType: 'aws_iam_user', path: 'user' }),
  aws_lb_listener: satellite({ awsType: 'aws_lb', path: 'load_balancer_arn' }),
  aws_lb_target_group: satellite(),
  aws_api_gateway_resource: satellite({ awsType: 'aws_api_gateway_rest_api', path: 'rest_api_id' }),
  aws_api_gateway_method: satellite({ awsType: 'aws_api_gateway_rest_api', path: 'rest_api_id' }),
  aws_api_gateway_stage: satellite({ awsType: 'aws_api_gateway_rest_api', path: 'rest_api_id' }),
  aws_api_gateway_integration: satellite({ awsType: 'aws_api_gateway_rest_api', path: 'rest_api_id' }),
  aws_ecs_task_definition: satellite(),
  aws_secretsmanager_secret_version: satellite({ awsType: 'aws_secretsmanager_secret', path: 'secret_id' }),
  aws_cloudwatch_event_target: satellite({ awsType: 'aws_cloudwatch_event_rule', path: 'rule' }),
  aws_sns_topic_subscription: satellite({ awsType: 'aws_sns_topic', path: 'topic_arn' }),

  // Context only: skipped silently
  aws_vpc: context,
  aws_subnet: context,
  aws_internet_gateway: context,
  aws_ecs_cluster: context,
  aws_route_table: context,
  aws_route_table_association: context,
  aws_main_route_table_association: context,
  aws_default_route_table: context,
  aws_route: context,
});

/** Classification of a type, or undefined when the type is not supported. */
export function classifyType(awsType: string): TypeInfo | undefined {
  return Object.prototype.hasOwnProperty.call(AWS_TYPES, awsType) ? AWS_TYPES[awsType] : undefined;
}

/** The node types that have a node (role `node`), with their subtypes. */
export function nodeTypes(): Array<{ awsType: string } & NodeTypeInfo> {
  return Object.entries(AWS_TYPES)
    .filter((entry): entry is [string, NodeTypeInfo] => entry[1].role === 'node')
    .map(([awsType, info]) => ({ awsType, ...info }));
}
