import { describe, expect, it } from 'vitest';
import { NODE_TYPES } from '../../src/index';
import { FACT_IDS, FACTS, isFactId, unknownFact } from '../../src/parsers/aws/facts';
import { CREATE_PROBES, INVOKE_PROBES, READ_PROBES } from '../../src/parsers/aws/action-classes';
import { AWS_TYPES, classifyType, nodeTypes } from '../../src/parsers/aws/type-map';
import type { RawResource } from '../../src/parsers/types';

const raw = (attributes: RawResource['attributes']): RawResource => ({
  address: 'aws_db_instance.db',
  awsType: 'aws_db_instance',
  attributes,
  refs: {},
  source: { file: 'plan.json', line: 0 },
});

describe('type-map', () => {
  it('maps the core types to the documented node types and subtypes', () => {
    const expected: Record<string, [string, string]> = {
      aws_instance: ['compute', 'ec2'],
      aws_lambda_function: ['compute', 'lambda'],
      aws_ecs_service: ['compute', 'ecs-service'],
      aws_lb: ['entry', 'load-balancer'],
      aws_api_gateway_rest_api: ['entry', 'api-gateway'],
      aws_lambda_function_url: ['entry', 'lambda-url'],
      aws_iam_role: ['identity', 'role'],
      aws_iam_instance_profile: ['identity', 'instance-profile'],
      aws_iam_openid_connect_provider: ['identity', 'oidc-provider'],
      aws_iam_user: ['identity', 'user'],
      aws_iam_role_policy: ['policy', 'inline'],
      aws_iam_policy: ['policy', 'managed'],
      aws_s3_bucket: ['data', 's3'],
      aws_db_instance: ['data', 'rds'],
      aws_dynamodb_table: ['data', 'dynamodb'],
      aws_secretsmanager_secret: ['secret', 'secrets-manager'],
      aws_bedrockagent_agent: ['ai', 'bedrock-agent'],
      aws_cloudtrail: ['logging', 'cloudtrail'],
      aws_guardduty_detector: ['logging', 'guardduty'],
      aws_flow_log: ['logging', 'flow-log'],
      aws_bedrock_model_invocation_logging_configuration: ['logging', 'bedrock-invocation'],
      aws_cloudwatch_event_rule: ['logging', 'alert-route'],
      aws_sns_topic: ['logging', 'alert-route'],
      aws_sns_topic_policy: ['logging', 'alert-route'],
    };
    for (const [awsType, [type, subtype]] of Object.entries(expected)) {
      expect(classifyType(awsType), awsType).toEqual({ role: 'node', type, subtype });
    }
    expect(nodeTypes().map((n) => n.awsType).sort()).toEqual(Object.keys(expected).sort());
  });

  it('only uses node types from the graph vocabulary, never internet', () => {
    for (const info of nodeTypes()) {
      expect(NODE_TYPES).toContain(info.type);
      expect(info.type).not.toBe('internet');
    }
  });

  it('folds satellites (no node) and records what they belong to', () => {
    for (const t of ['aws_security_group', 'aws_lb_listener', 'aws_lb_target_group', 'aws_api_gateway_resource', 'aws_api_gateway_method', 'aws_api_gateway_integration', 'aws_api_gateway_stage', 'aws_ecs_task_definition', 'aws_secretsmanager_secret_version', 'aws_iam_role_policy_attachment', 'aws_iam_user_policy_attachment', 'aws_cloudwatch_event_target', 'aws_sns_topic_subscription']) {
      expect(classifyType(t)?.role, t).toBe('satellite');
    }
    expect(classifyType('aws_iam_role_policy_attachment')).toEqual({ role: 'satellite', owner: { awsType: 'aws_iam_role', path: 'role' } });
    expect(classifyType('aws_iam_user_policy_attachment')).toEqual({ role: 'satellite', owner: { awsType: 'aws_iam_user', path: 'user' } });
    expect(classifyType('aws_api_gateway_method')).toEqual({ role: 'satellite', owner: { awsType: 'aws_api_gateway_rest_api', path: 'rest_api_id' } });
    expect(classifyType('aws_secretsmanager_secret_version')).toEqual({ role: 'satellite', owner: { awsType: 'aws_secretsmanager_secret', path: 'secret_id' } });
    expect(classifyType('aws_api_gateway_stage')).toEqual({ role: 'satellite', owner: { awsType: 'aws_api_gateway_rest_api', path: 'rest_api_id' } });
  });

  it('marks context-only types so they are skipped silently', () => {
    for (const t of ['aws_vpc', 'aws_subnet', 'aws_internet_gateway', 'aws_ecs_cluster', 'aws_route_table', 'aws_route']) {
      expect(classifyType(t)).toEqual({ role: 'context' });
    }
  });

  it('returns undefined for unsupported types, including names that are object prototype keys', () => {
    for (const t of ['aws_sqs_queue', 'google_compute_instance', '', 'constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(classifyType(t), t).toBeUndefined();
    }
  });

  it('is frozen, so nothing can change the table at runtime', () => {
    expect(Object.isFrozen(AWS_TYPES)).toBe(true);
  });
});

describe('facts', () => {
  it('has unique ids in "<domain>:<fact>" kebab-case form', () => {
    expect(new Set(FACT_IDS).size).toBe(FACT_IDS.length);
    for (const id of FACT_IDS) expect(id).toMatch(/^[a-z0-9]+:[a-z0-9-]+$/);
  });
  it('contains the ids named in the requirements', () => {
    for (const id of ['s3:public-acl', 's3:no-public-access-block', 'ec2:imdsv1', 'rds:publicly-accessible', 'rds:unencrypted', 'lambda:url-auth-none', 'rds:managed-master-secret', 'unknown:policy']) {
      expect(FACT_IDS, id).toContain(id);
    }
    expect(FACTS.EC2_IMDSV1).toBe('ec2:imdsv1');
  });
  it('builds and recognises unknown:<attribute> findings', () => {
    expect(unknownFact('iam_database_authentication_enabled')).toBe('unknown:iam_database_authentication_enabled');
    expect(isFactId('unknown:cidr_blocks')).toBe(true);
    expect(isFactId('unknown:')).toBe(false);
    expect(isFactId('ec2:imdsv1')).toBe(true);
    expect(isFactId('made:up')).toBe(false);
  });
});

describe('action classes', () => {
  const ctx = { region: 'us-east-1', account: '123456789012' };

  it('probes concrete actions (no wildcards) for each readable subtype', () => {
    for (const [subtype, probe] of Object.entries(READ_PROBES)) {
      expect(probe.actions.length, subtype).toBeGreaterThan(0);
      for (const a of probe.actions) expect(a, `${subtype} ${a}`).toMatch(/^[a-z0-9-]+:[A-Za-z]+$/);
    }
    for (const a of [...Object.values(CREATE_PROBES).map((c) => c.action), ...Object.values(INVOKE_PROBES).map((i) => i.action)]) {
      expect(a).toMatch(/^[a-z0-9-]+:[A-Za-z]+$/);
    }
  });

  it('tests S3 objects under the bucket and the other targets by ARN', () => {
    const target = { arn: 'arn:aws:s3:::b', raw: raw({}) };
    expect(READ_PROBES.s3!.resourcesOf(target, ctx)).toEqual(['arn:aws:s3:::b/*']);
    expect(READ_PROBES.s3!.actions).toEqual(['s3:GetObject']);
    expect(READ_PROBES.dynamodb!.resourcesOf({ arn: 'arn:t', raw: raw({}) }, ctx)).toEqual(['arn:t']);
    expect(READ_PROBES['secrets-manager']!.actions).toEqual(['secretsmanager:GetSecretValue']);
  });

  describe('RDS', () => {
    const probe = READ_PROBES.rds!;
    it('applies only when IAM database authentication is a known true', () => {
      expect(probe.applies!(raw({ iam_database_authentication_enabled: true }))).toBe(true);
      for (const value of [false, null, 'true', 1, undefined, { unknown: true, ref: 'x', refs: [] }]) {
        expect(probe.applies!(raw({ iam_database_authentication_enabled: value as never })), String(value)).toBe(false);
      }
      expect(probe.applies!(raw({}))).toBe(false);
    });
    it('probes rds-db:connect on the database user ARN the linker passes in', () => {
      expect(probe.actions).toEqual(['rds-db:connect']);
      const arn = 'arn:aws:rds-db:us-east-1:123456789012:dbuser:db-X/app';
      expect(probe.resourcesOf({ arn, raw: raw({ username: 'app' }) }, ctx)).toEqual([arn]);
    });
  });

  it('knows how to create a resource for each service principal used by pass-role', () => {
    expect(CREATE_PROBES['lambda.amazonaws.com']!.action).toBe('lambda:CreateFunction');
    expect(CREATE_PROBES['ec2.amazonaws.com']!.action).toBe('ec2:RunInstances');
    expect(CREATE_PROBES['ecs-tasks.amazonaws.com']!.action).toBe('ecs:RunTask');
    expect(CREATE_PROBES['lambda.amazonaws.com']!.resourceOf(ctx)).toBe('arn:aws:lambda:us-east-1:123456789012:function:placeholder');
    expect(CREATE_PROBES['ec2.amazonaws.com']!.resourceOf(ctx)).toMatch(/^arn:aws:ec2:us-east-1:123456789012:instance\//);
  });

  it('invokes Lambda functions and Bedrock agents', () => {
    expect(INVOKE_PROBES.lambda!.action).toBe('lambda:InvokeFunction');
    expect(INVOKE_PROBES['bedrock-agent']!.action).toBe('bedrock:InvokeAgent');
  });
});
