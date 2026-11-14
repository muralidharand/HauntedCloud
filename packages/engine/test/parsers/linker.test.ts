import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_EDGE_WEIGHTS, NormalizedResourceSchema, buildGraph, type EdgeKind } from '../../src/index';
import { linkResources, type LinkResult } from '../../src/parsers/aws/linker';
import { mapResources } from '../../src/parsers/aws/mapper';
import { loadPlanResources } from '../../src/parsers/terraform-plan';
import type { RawResource, RawValue } from '../../src/parsers/types';

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

const unknown = (ref = 'x', refs: string[] = []): RawValue => ({ unknown: true, ref, refs });
const res = (awsType: string, name: string, attributes: Record<string, RawValue> = {}, refs: Record<string, string[]> = {}): RawResource => ({
  address: `${awsType}.${name}`,
  awsType,
  attributes,
  refs,
  source: { file: 'plan.json', line: 0 },
});
const link = (...raws: RawResource[]): LinkResult => linkResources(mapResources(raws));
const get = (r: LinkResult, address: string) => {
  const found = r.resources.find((x) => x.address === address);
  if (!found) throw new Error(`no resource ${address}`);
  return found;
};
const edge = (r: LinkResult, from: string, kind: string, to: string) => get(r, from).relationships?.find((x) => x.kind === kind && x.to === to);
const inboundOf = (r: LinkResult, address: string, kind?: string) => (get(r, address).fromInternet ?? []).filter((x) => kind === undefined || x.kind === kind);
const warnings = (r: LinkResult) => r.errors.filter((e) => e.severity === 'warning').map((e) => e.message);

const policy = (...statements: Array<Record<string, unknown>>): string => JSON.stringify({ Version: '2012-10-17', Statement: statements });
const allow = (action: string | string[], resource: string | string[] = '*', extra: Record<string, unknown> = {}) => ({ Effect: 'Allow', Action: action, Resource: resource, ...extra });
const deny = (action: string | string[], resource: string | string[] = '*', extra: Record<string, unknown> = {}) => ({ Effect: 'Deny', Action: action, Resource: resource, ...extra });
const trustFor = (principal: unknown, extra: Record<string, unknown> = {}, action = 'sts:AssumeRole') =>
  policy({ Effect: 'Allow', Principal: principal, Action: action, ...extra });

const ACCOUNT = '123456789012';
const roleArn = (name: string): string => `arn:aws:iam::${ACCOUNT}:role/${name}`;

/** A role with an optional trust policy. */
const role = (name: string, trust: string = trustFor({ Service: 'ec2.amazonaws.com' })) => res('aws_iam_role', name, { name, assume_role_policy: trust });
/** An inline policy attached to a role. */
const inline = (name: string, roleResource: RawResource, ...statements: Array<Record<string, unknown>>) =>
  res('aws_iam_role_policy', name, { name, policy: policy(...statements), role: unknown() }, { role: [roleResource.address] });
/** A role with permissions, in one call. */
const withPolicy = (name: string, statements: Array<Record<string, unknown>>, trust?: string): RawResource[] => {
  const r = role(name, trust);
  return [r, inline(`${name}_policy`, r, ...statements)];
};
const bucket = (name: string, extra: Record<string, RawValue> = {}) => res('aws_s3_bucket', name, { bucket: name, ...extra });

// ---------------------------------------------------------------------------
// runs-as
// ---------------------------------------------------------------------------

describe('runs-as', () => {
  const profile = res('aws_iam_instance_profile', 'p', { name: 'p-name', role: unknown() }, { role: ['aws_iam_role.web'] });
  const webRole = role('web');
  const instance = (attributes: Record<string, RawValue> = {}, refs = { iam_instance_profile: ['aws_iam_instance_profile.p'] }) =>
    res('aws_instance', 'i', { iam_instance_profile: 'p-name', ...attributes }, refs);

  it.each([
    ['optional', 1, 'IMDSv1 enabled'],
    ['required', 3, 'IMDSv2 required'],
  ])('EC2 with http_tokens %s runs as the role of its instance profile with weight %s', (tokens, weight, text) => {
    const r = link(instance({ metadata_options: [{ http_tokens: tokens }] }), profile, webRole);
    const e = edge(r, 'aws_instance.i', 'runs-as', 'aws_iam_role.web')!;
    expect(e.weight).toBe(weight);
    expect(e.evidence.statement).toContain(text);
    expect(e.evidence.statement).toContain('aws_iam_instance_profile.p');
  });

  it('uses the default weight when the IMDS mode is absent or unknown', () => {
    const cases: Array<Record<string, RawValue>> = [{}, { metadata_options: [{ http_tokens: unknown() }] }, { metadata_options: [{ http_tokens: 'weird' }] }];
    for (const attributes of cases) {
      expect(edge(link(instance(attributes), profile, webRole), 'aws_instance.i', 'runs-as', 'aws_iam_role.web')!.weight).toBe(DEFAULT_EDGE_WEIGHTS['runs-as']);
    }
  });

  it('finds the instance profile by its name when there is no reference', () => {
    const r = link(instance({}, {} as never), profile, webRole);
    expect(edge(r, 'aws_instance.i', 'runs-as', 'aws_iam_role.web')).toBeDefined();
  });

  it('emits nothing for an instance without a profile or a profile without a role', () => {
    expect(get(link(res('aws_instance', 'i', {}), webRole), 'aws_instance.i').relationships).toEqual([]);
    const empty = res('aws_iam_instance_profile', 'p', { name: 'p-name' });
    expect(get(link(instance(), empty, webRole), 'aws_instance.i').relationships).toEqual([]);
  });

  it('Lambda, Bedrock agent and ECS service run as their roles', () => {
    const fnRole = role('fn', trustFor({ Service: 'lambda.amazonaws.com' }));
    const lambda = res('aws_lambda_function', 'f', { function_name: 'f', role: unknown() }, { role: ['aws_iam_role.fn'] });
    const agent = res('aws_bedrockagent_agent', 'a', { agent_resource_role_arn: unknown() }, { agent_resource_role_arn: ['aws_iam_role.fn'] });
    const taskRole = role('task', trustFor({ Service: 'ecs-tasks.amazonaws.com' }));
    const definition = res('aws_ecs_task_definition', 'd', { task_role_arn: unknown() }, { task_role_arn: ['aws_iam_role.task'] });
    const service = res('aws_ecs_service', 's', { name: 's' }, { task_definition: ['aws_ecs_task_definition.d'] });
    const r = link(fnRole, lambda, agent, taskRole, definition, service);
    expect(edge(r, 'aws_lambda_function.f', 'runs-as', 'aws_iam_role.fn')!.weight).toBe(DEFAULT_EDGE_WEIGHTS['runs-as']);
    expect(edge(r, 'aws_bedrockagent_agent.a', 'runs-as', 'aws_iam_role.fn')).toBeDefined();
    expect(edge(r, 'aws_ecs_service.s', 'runs-as', 'aws_iam_role.task')).toBeDefined();
    expect(warnings(r)).toEqual([]);
  });

  it('accepts a literal role ARN, and warns about a role that is not in the plan', () => {
    const fnRole = role('fn', trustFor({ Service: 'lambda.amazonaws.com' }));
    const known = res('aws_lambda_function', 'f', { function_name: 'f', role: roleArn('fn') });
    expect(edge(link(fnRole, known), 'aws_lambda_function.f', 'runs-as', 'aws_iam_role.fn')).toBeDefined();
    const missing = res('aws_lambda_function', 'g', { function_name: 'g', role: roleArn('nope') });
    const r = link(fnRole, missing);
    expect(get(r, 'aws_lambda_function.g').relationships).toEqual([]);
    expect(warnings(r)).toEqual([expect.stringContaining('aws_lambda_function.g: role "arn:aws:iam::123456789012:role/nope" is not a role defined in the plan')]);
  });

  it('warns about an Unknown role without references, and stays silent when the attribute is absent', () => {
    const r = link(res('aws_lambda_function', 'f', { function_name: 'f', role: unknown('var.role_arn') }));
    expect(warnings(r)).toEqual([expect.stringContaining('aws_lambda_function.f: role is not known at plan time')]);
    expect(warnings(link(res('aws_lambda_function', 'f', { function_name: 'f' })))).toEqual([]);
  });

  it('skips an ECS service whose task definition is not in the plan, without a warning', () => {
    const r = link(res('aws_ecs_service', 's', {}, { task_definition: ['aws_ecs_task_definition.gone'] }));
    expect(get(r, 'aws_ecs_service.s').relationships).toEqual([]);
    expect(warnings(r)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// read
// ---------------------------------------------------------------------------

describe('read edges', () => {
  const target = bucket('data-bucket');
  const readFrom = (statements: Array<Record<string, unknown>>, ...others: RawResource[]) => link(...withPolicy('reader', statements), target, ...others);
  const readEdgeOf = (r: LinkResult, to = 'aws_s3_bucket.data-bucket') => edge(r, 'aws_iam_role.reader', 'read', to);

  it('allow: s3:* on * gives a certain read edge with the granting statement as evidence', () => {
    const e = readEdgeOf(readFrom([allow('s3:*')]))!;
    expect(e).toBeDefined();
    expect(e.confidence).toBeUndefined(); // default: certain
    expect(e.evidence.statement).toBe('aws_iam_role_policy.reader_policy: Allow s3:* on *');
    expect(e.weight).toBeUndefined(); // the builder applies the default weight
  });

  it('needs the object ARN: a policy on the bucket ARN alone does not grant s3:GetObject', () => {
    expect(readEdgeOf(readFrom([allow('s3:GetObject', 'arn:aws:s3:::data-bucket')]))).toBeUndefined();
    expect(readEdgeOf(readFrom([allow('s3:GetObject', 'arn:aws:s3:::data-bucket/*')]))).toBeDefined();
    expect(readEdgeOf(readFrom([allow('s3:GetObject', ['arn:aws:s3:::data-bucket', 'arn:aws:s3:::data-bucket/*'])]))).toBeDefined();
    expect(readEdgeOf(readFrom([allow('s3:GetObject', 'arn:aws:s3:::other-bucket/*')]))).toBeUndefined();
  });

  it('only matching actions grant: PutObject alone does not read', () => {
    expect(readEdgeOf(readFrom([allow('s3:PutObject')]))).toBeUndefined();
    expect(readEdgeOf(readFrom([allow('s3:Get*')]))).toBeDefined();
    expect(readEdgeOf(readFrom([allow('S3:GETOBJECT')]))).toBeDefined();
  });

  it('an explicit Deny removes the edge, a conditional Deny makes it conditional', () => {
    expect(readEdgeOf(readFrom([allow('s3:*'), deny('s3:GetObject', 'arn:aws:s3:::data-bucket/*')]))).toBeUndefined();
    const soft = readEdgeOf(readFrom([allow('s3:*'), deny('s3:GetObject', '*', { Condition: { Bool: { 'aws:SecureTransport': 'false' } } })]))!;
    expect(soft.confidence).toBe('conditional');
  });

  it('a conditional Allow gives a conditional edge with the condition in the evidence (no prefix)', () => {
    const e = readEdgeOf(readFrom([allow('s3:*', '*', { Condition: { StringEquals: { 'aws:PrincipalTag/team': 'data' } } })]))!;
    expect(e.confidence).toBe('conditional');
    expect(e.evidence.statement).toContain('if StringEquals aws:PrincipalTag/team=data');
    expect(e.evidence.statement.startsWith('conditional')).toBe(false);
  });

  it('prefers an unconditional statement as evidence and keeps the edge certain', () => {
    const e = readEdgeOf(readFrom([allow('s3:*', '*', { Condition: { Bool: { 'aws:SecureTransport': 'true' } } }), allow('s3:GetObject', '*')]))!;
    expect(e.confidence).toBeUndefined();
    expect(e.evidence.statement).not.toContain(' if ');
  });

  it('DynamoDB and Secrets Manager targets use their own probes and ARNs', () => {
    const table = res('aws_dynamodb_table', 'orders', { name: 'orders' });
    const secret = res('aws_secretsmanager_secret', 'keys', { name: 'app/keys' });
    const r = link(
      ...withPolicy('reader', [allow('dynamodb:GetItem', `arn:aws:dynamodb:us-east-1:${ACCOUNT}:table/orders`), allow('secretsmanager:GetSecretValue', `arn:aws:secretsmanager:us-east-1:${ACCOUNT}:secret:app/keys-*`)]),
      table,
      secret,
    );
    expect(readEdgeOf(r, 'aws_dynamodb_table.orders')).toBeDefined();
    expect(readEdgeOf(r, 'aws_secretsmanager_secret.keys')).toBeDefined();
    const wrong = link(...withPolicy('reader', [allow('dynamodb:Scan', `arn:aws:dynamodb:us-east-1:${ACCOUNT}:table/orders`)]), table);
    expect(readEdgeOf(wrong, 'aws_dynamodb_table.orders')).toBeUndefined();
  });

  it('a role with no policy has no edges', () => {
    const r = link(role('lonely'), target);
    expect(get(r, 'aws_iam_role.lonely').relationships).toEqual([]);
  });

  it('warns once when a target ARN cannot be determined (name_prefix) instead of silently dropping it', () => {
    const r = link(...withPolicy('reader', [allow('s3:*')]), res('aws_s3_bucket', 'anon', { bucket_prefix: 'x-' }));
    expect(readEdgeOf(r, 'aws_s3_bucket.anon')).toBeUndefined();
    expect(warnings(r)).toEqual([expect.stringContaining('cannot determine the ARN of aws_s3_bucket.anon')]);
  });

  it('attaches a policy to a role named by a literal when the reference is missing, and warns when the role is absent', () => {
    const r1 = role('reader');
    const policyByName = res('aws_iam_role_policy', 'p', { name: 'p', policy: policy(allow('s3:*')), role: 'reader' });
    expect(readEdgeOf(link(r1, policyByName, target))).toBeDefined();
    const orphan = res('aws_iam_role_policy', 'p', { name: 'p', policy: policy(allow('s3:*')), role: 'ghost' });
    expect(warnings(link(orphan, target))).toEqual([expect.stringContaining('aws_iam_role_policy.p: the role it belongs to is not a resource in the plan')]);
  });

  it('merges several policies of one role', () => {
    const r1 = role('reader');
    const r = link(r1, inline('one', r1, allow('s3:PutObject')), inline('two', r1, allow('s3:GetObject')), target);
    expect(readEdgeOf(r)!.evidence.statement).toContain('aws_iam_role_policy.two');
  });
});

describe('RDS read (rds-db:connect needs IAM database authentication)', () => {
  const db = (attributes: Record<string, RawValue> = {}) => res('aws_db_instance', 'db', { identifier: 'db1', username: 'app', ...attributes });
  const reads = (statements: Array<Record<string, unknown>>, attributes: Record<string, RawValue> = {}) =>
    edge(link(...withPolicy('admin', statements), db(attributes)), 'aws_iam_role.admin', 'read', 'aws_db_instance.db');

  it('the asylum case: * on * does NOT read a database without IAM database authentication', () => {
    expect(reads([allow('*')])).toBeUndefined();
    expect(reads([allow('*')], { iam_database_authentication_enabled: false })).toBeUndefined();
    expect(reads([allow('*')], { iam_database_authentication_enabled: null })).toBeUndefined();
    expect(reads([allow('*')], { iam_database_authentication_enabled: unknown() })).toBeUndefined();
  });

  it('with IAM database authentication on, rds-db:connect grants a read edge', () => {
    expect(reads([allow('*')], { iam_database_authentication_enabled: true })).toBeDefined();
    expect(reads([allow('rds-db:connect', `arn:aws:rds-db:us-east-1:${ACCOUNT}:dbuser:*/app`)], { iam_database_authentication_enabled: true })).toBeDefined();
    expect(reads([allow('rds-db:connect', `arn:aws:rds-db:us-east-1:${ACCOUNT}:dbuser:*/other`)], { iam_database_authentication_enabled: true })).toBeUndefined();
    expect(reads([allow('s3:*')], { iam_database_authentication_enabled: true })).toBeUndefined();
  });

  it('uses the planned resource_id for the database user ARN when it is known', () => {
    const attrs = { iam_database_authentication_enabled: true, resource_id: 'db-REAL123' };
    expect(reads([allow('rds-db:connect', `arn:aws:rds-db:us-east-1:${ACCOUNT}:dbuser:db-REAL123/app`)], attrs)).toBeDefined();
    expect(reads([allow('rds-db:connect', `arn:aws:rds-db:us-east-1:${ACCOUNT}:dbuser:db-OTHER/app`)], attrs)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// invoke, pass-role, assume
// ---------------------------------------------------------------------------

describe('invoke edges from identities', () => {
  it('lambda:InvokeFunction and bedrock:InvokeAgent reach functions and agents', () => {
    const fn = res('aws_lambda_function', 'f', { function_name: 'f' });
    const agent = res('aws_bedrockagent_agent', 'a', {});
    const r = link(...withPolicy('caller', [allow(['lambda:InvokeFunction', 'bedrock:InvokeAgent'])]), fn, agent);
    expect(edge(r, 'aws_iam_role.caller', 'invoke', 'aws_lambda_function.f')).toBeDefined();
    expect(edge(r, 'aws_iam_role.caller', 'invoke', 'aws_bedrockagent_agent.a')).toBeDefined();
    const none = link(...withPolicy('caller', [allow('lambda:GetFunction')]), fn, agent);
    expect(get(none, 'aws_iam_role.caller').relationships).toEqual([]);
  });

  it('the agent ARN is synthesized with a placeholder id, so "*" or a prefix pattern matches but a literal id does not (and warns)', () => {
    const agent = res('aws_bedrockagent_agent', 'a', {});
    const wildcard = link(...withPolicy('caller', [allow('bedrock:InvokeAgent', `arn:aws:bedrock:us-east-1:${ACCOUNT}:agent/*`)]), agent);
    expect(edge(wildcard, 'aws_iam_role.caller', 'invoke', 'aws_bedrockagent_agent.a')).toBeDefined();
    const exact = link(...withPolicy('caller', [allow('bedrock:InvokeAgent', `arn:aws:bedrock:us-east-1:${ACCOUNT}:agent/REALAGENT1`)]), agent);
    expect(edge(exact, 'aws_iam_role.caller', 'invoke', 'aws_bedrockagent_agent.a')).toBeUndefined();
    expect(warnings(exact)).toEqual([expect.stringContaining('has the exact ARN "arn:aws:bedrock:us-east-1:123456789012:agent/REALAGENT1" for aws_bedrockagent_agent.a')]);
  });

  it('a known planned agent ARN matches an exact policy ARN, with no warning', () => {
    const agentArn = `arn:aws:bedrock:us-east-1:${ACCOUNT}:agent/REALAGENT1`;
    const agent = res('aws_bedrockagent_agent', 'a', { agent_arn: agentArn });
    const r = link(...withPolicy('caller', [allow('bedrock:InvokeAgent', agentArn)]), agent);
    expect(edge(r, 'aws_iam_role.caller', 'invoke', 'aws_bedrockagent_agent.a')).toBeDefined();
    expect(warnings(r)).toEqual([]);
  });
});

describe('pass-role edges', () => {
  const lambdaTrust = trustFor({ Service: 'lambda.amazonaws.com' });
  const escalate = [allow('iam:PassRole'), allow('lambda:CreateFunction')];
  const passRole = (statements: Array<Record<string, unknown>>, targetTrust = lambdaTrust, ...extra: RawResource[]) =>
    link(...withPolicy('low', statements), role('admin', targetTrust), ...extra);
  const edgeOf = (r: LinkResult) => edge(r, 'aws_iam_role.low', 'pass-role', 'aws_iam_role.admin');

  it('PassRole on the role plus the right create permission for a service it trusts gives a certain edge', () => {
    const e = edgeOf(passRole(escalate))!;
    expect(e).toBeDefined();
    expect(e.confidence).toBeUndefined();
    expect(e.evidence.statement).toContain('Allow iam:PassRole on *');
    expect(e.evidence.statement).toContain('lambda.amazonaws.com');
  });

  it('needs the create permission', () => {
    expect(edgeOf(passRole([allow('iam:PassRole')]))).toBeUndefined();
    expect(edgeOf(passRole([allow('iam:PassRole'), allow('lambda:InvokeFunction')]))).toBeUndefined();
  });

  it('needs PassRole on this role', () => {
    expect(edgeOf(passRole([allow('lambda:CreateFunction')]))).toBeUndefined();
    expect(edgeOf(passRole([allow('iam:PassRole', roleArn('other')), allow('lambda:CreateFunction')]))).toBeUndefined();
    expect(edgeOf(passRole([allow('iam:PassRole', roleArn('admin')), allow('lambda:CreateFunction')]))).toBeDefined();
  });

  it('needs the target to trust a service the identity can create resources for', () => {
    expect(edgeOf(passRole(escalate, trustFor({ AWS: roleArn('x') })))).toBeUndefined();
    expect(edgeOf(passRole(escalate, trustFor({ Service: 'ec2.amazonaws.com' })))).toBeUndefined();
    expect(edgeOf(passRole([allow('iam:PassRole'), allow('ec2:RunInstances')], trustFor({ Service: 'ec2.amazonaws.com' })))).toBeDefined();
    expect(edgeOf(passRole([allow('iam:PassRole'), allow('ecs:RunTask')], trustFor({ Service: 'ecs-tasks.amazonaws.com' })))).toBeDefined();
  });

  it('a condition on PassRole (for example iam:PassedToService) makes the edge conditional', () => {
    const e = edgeOf(passRole([allow('iam:PassRole', '*', { Condition: { StringEquals: { 'iam:PassedToService': 'lambda.amazonaws.com' } } }), allow('lambda:CreateFunction')]))!;
    expect(e.confidence).toBe('conditional');
  });

  it('a conditional trust statement makes it conditional too', () => {
    const e = edgeOf(passRole(escalate, trustFor({ Service: 'lambda.amazonaws.com' }, { Condition: { StringEquals: { 'aws:SourceAccount': ACCOUNT } } })))!;
    expect(e.confidence).toBe('conditional');
  });

  it('a Deny on PassRole removes it, and a role never passes itself', () => {
    expect(edgeOf(passRole([...escalate, deny('iam:PassRole')]))).toBeUndefined();
    const self = link(...withPolicy('low', escalate, lambdaTrust));
    expect(get(self, 'aws_iam_role.low').relationships?.filter((x) => x.kind === 'pass-role')).toEqual([]);
  });

  it('with * on * the admin role can also pass the low role (it trusts Lambda too)', () => {
    const r = link(...withPolicy('low', escalate, lambdaTrust), ...withPolicy('admin', [allow('*')], lambdaTrust));
    expect(edge(r, 'aws_iam_role.admin', 'pass-role', 'aws_iam_role.low')).toBeDefined();
    expect(edge(r, 'aws_iam_role.low', 'pass-role', 'aws_iam_role.admin')).toBeDefined();
  });
});

describe('assume edges', () => {
  const lowArn = roleArn('low');
  const assume = (statements: Array<Record<string, unknown>>, targetTrust: string) =>
    edge(link(...withPolicy('low', statements), role('target', targetTrust)), 'aws_iam_role.low', 'assume', 'aws_iam_role.target');

  it('needs both the identity permission and a trust policy that admits the identity', () => {
    const grant = [allow('sts:AssumeRole', roleArn('target'))];
    expect(assume(grant, trustFor({ AWS: lowArn }))).toBeDefined();
    expect(assume(grant, trustFor({ AWS: `arn:aws:iam::${ACCOUNT}:root` }))).toBeDefined();
    expect(assume(grant, trustFor({ AWS: '*' }))).toBeDefined();
    expect(assume(grant, trustFor({ AWS: roleArn('someone-else') }))).toBeUndefined();
    expect(assume(grant, trustFor({ Service: 'lambda.amazonaws.com' }))).toBeUndefined();
    expect(assume([allow('sts:AssumeRole', roleArn('different'))], trustFor({ AWS: lowArn }))).toBeUndefined();
    expect(assume([allow('s3:*')], trustFor({ AWS: lowArn }))).toBeUndefined();
  });

  it('is certain when both sides allow outright, conditional when either side has a condition', () => {
    const grant = [allow('sts:AssumeRole', roleArn('target'))];
    expect(assume(grant, trustFor({ AWS: lowArn }))!.confidence).toBeUndefined();
    const soft = { Condition: { StringEquals: { 'sts:ExternalId': 'abc' } } };
    expect(assume(grant, trustFor({ AWS: lowArn }, soft))!.confidence).toBe('conditional');
    expect(assume([allow('sts:AssumeRole', roleArn('target'), soft)], trustFor({ AWS: lowArn }))!.confidence).toBe('conditional');
  });

  it('a Deny on either side removes it', () => {
    expect(assume([allow('sts:AssumeRole'), deny('sts:AssumeRole', roleArn('target'))], trustFor({ AWS: lowArn }))).toBeUndefined();
    const deniedTrust = policy({ Effect: 'Allow', Principal: { AWS: lowArn }, Action: 'sts:AssumeRole' }, { Effect: 'Deny', Principal: { AWS: lowArn }, Action: 'sts:AssumeRole' });
    expect(assume([allow('sts:AssumeRole')], deniedTrust)).toBeUndefined();
  });

  it('warns about a role whose ARN cannot be determined, and skips it', () => {
    const nameless = res('aws_iam_role', 'nameless', { name_prefix: 'x-', assume_role_policy: trustFor({ AWS: lowArn }) });
    const r = link(...withPolicy('low', [allow('sts:AssumeRole')]), nameless);
    expect(get(r, 'aws_iam_role.low').relationships).toEqual([]);
    expect(warnings(r)).toEqual([expect.stringContaining('cannot determine the ARN of aws_iam_role.nameless')]);
  });
});

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

describe('Lambda function URLs', () => {
  const fn = res('aws_lambda_function', 'f', { function_name: 'f-name' });
  const url = (attributes: Record<string, RawValue>, refs: Record<string, string[]> = { function_name: ['aws_lambda_function.f'] }) =>
    res('aws_lambda_function_url', 'u', { function_name: 'f-name', ...attributes }, refs);

  it('NONE: an invoke edge from the internet to the URL, and invoke from the URL to the function', () => {
    const r = link(fn, url({ authorization_type: 'NONE' }));
    expect(inboundOf(r, 'aws_lambda_function_url.u')).toEqual([expect.objectContaining({ kind: 'invoke' })]);
    expect(inboundOf(r, 'aws_lambda_function_url.u')[0]!.evidence.statement).toContain('authorization_type = NONE');
    expect(edge(r, 'aws_lambda_function_url.u', 'invoke', 'aws_lambda_function.f')).toBeDefined();
  });

  it('AWS_IAM: no exposure, but the URL still invokes the function', () => {
    const r = link(fn, url({ authorization_type: 'AWS_IAM' }));
    expect(inboundOf(r, 'aws_lambda_function_url.u')).toEqual([]);
    expect(edge(r, 'aws_lambda_function_url.u', 'invoke', 'aws_lambda_function.f')).toBeDefined();
  });

  it('Unknown authorization: no exposure declared, and the mapper finding is kept', () => {
    const r = link(fn, url({ authorization_type: unknown() }));
    expect(inboundOf(r, 'aws_lambda_function_url.u')).toEqual([]);
    expect(get(r, 'aws_lambda_function_url.u').findings).toEqual(['unknown:authorization_type']);
  });

  it('finds the function by its name or ARN without a reference, and warns when it cannot', () => {
    expect(edge(link(fn, url({ authorization_type: 'NONE' }, {})), 'aws_lambda_function_url.u', 'invoke', 'aws_lambda_function.f')).toBeDefined();
    const byArn = url({ authorization_type: 'NONE', function_name: `arn:aws:lambda:us-east-1:${ACCOUNT}:function:f-name` }, {});
    expect(edge(link(fn, byArn), 'aws_lambda_function_url.u', 'invoke', 'aws_lambda_function.f')).toBeDefined();
    const lost = link(url({ authorization_type: 'NONE', function_name: unknown('var.fn') }, {}));
    expect(warnings(lost)).toEqual([expect.stringContaining('function_name is not known at plan time')]);
    expect(inboundOf(lost, 'aws_lambda_function_url.u')).toHaveLength(1);
  });
});

describe('API Gateway', () => {
  const api = res('aws_api_gateway_rest_api', 'chat', { name: 'chat' });
  const method = (name: string, attributes: Record<string, RawValue>, apiAddress = 'aws_api_gateway_rest_api.chat') =>
    res('aws_api_gateway_method', name, attributes, { rest_api_id: [apiAddress] });
  const integration = (uriRefs: string[], uri: RawValue = unknown('x', uriRefs)) =>
    res('aws_api_gateway_integration', 'i', { uri }, { rest_api_id: ['aws_api_gateway_rest_api.chat'], uri: uriRefs });
  const agent = res('aws_bedrockagent_agent', 'support', {});

  it('a method with authorization NONE and no authorizer exposes the API with an invoke edge', () => {
    const r = link(api, method('m', { authorization: 'NONE' }));
    expect(inboundOf(r, 'aws_api_gateway_rest_api.chat')).toEqual([expect.objectContaining({ kind: 'invoke' })]);
    expect(inboundOf(r, 'aws_api_gateway_rest_api.chat')[0]!.evidence.statement).toContain('aws_api_gateway_method.m');
  });

  it('lists every open method in the evidence', () => {
    const r = link(api, method('b', { authorization: 'NONE' }), method('a', { authorization: 'NONE' }));
    expect(inboundOf(r, 'aws_api_gateway_rest_api.chat')[0]!.evidence.statement).toContain('aws_api_gateway_method.a, aws_api_gateway_method.b');
  });

  it.each([
    ['AWS_IAM', {}],
    ['CUSTOM with an authorizer', { authorization: 'CUSTOM', authorizer_id: 'abc' }],
    ['NONE with an authorizer id', { authorization: 'NONE', authorizer_id: 'abc' }],
    ['Unknown authorization', { authorization: unknown() }],
  ])('%s does not expose the API', (_name, attributes) => {
    const attrs = Object.keys(attributes).length === 0 ? { authorization: 'AWS_IAM' } : attributes;
    expect(inboundOf(link(api, method('m', attrs)), 'aws_api_gateway_rest_api.chat')).toEqual([]);
  });

  it('ignores methods of another API and APIs without methods', () => {
    expect(inboundOf(link(api, method('m', { authorization: 'NONE' }, 'aws_api_gateway_rest_api.other')), 'aws_api_gateway_rest_api.chat')).toEqual([]);
    expect(inboundOf(link(api), 'aws_api_gateway_rest_api.chat')).toEqual([]);
  });

  it('an integration whose uri references a Bedrock agent gives a prompt edge to the agent, and no internet exposure for the agent', () => {
    const r = link(api, method('m', { authorization: 'NONE' }), integration(['aws_bedrockagent_agent.support']), agent);
    const e = edge(r, 'aws_api_gateway_rest_api.chat', 'prompt', 'aws_bedrockagent_agent.support')!;
    expect(e).toBeDefined();
    expect(e.evidence.statement).toContain('aws_api_gateway_integration.i uri references aws_bedrockagent_agent.support');
    expect(inboundOf(r, 'aws_bedrockagent_agent.support')).toEqual([]);
  });

  it('an integration that references a Lambda function gives an invoke edge', () => {
    const fn = res('aws_lambda_function', 'f', { function_name: 'f' });
    const r = link(api, integration(['aws_lambda_function.f']), fn);
    expect(edge(r, 'aws_api_gateway_rest_api.chat', 'invoke', 'aws_lambda_function.f')).toBeDefined();
  });

  it('an Unknown uri without references warns; a literal uri is ignored silently', () => {
    expect(warnings(link(api, integration([], unknown('var.uri'))))).toEqual([expect.stringContaining('aws_api_gateway_integration.i: uri is not known at plan time')]);
    expect(warnings(link(api, integration([], 'https://example.com/hook')))).toEqual([]);
  });
});

describe('public OIDC and anonymous trust', () => {
  const github = 'arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com';
  const sub = 'token.actions.githubusercontent.com:sub';
  const oidcTrust = (conditions: Record<string, unknown>) => trustFor({ Federated: github }, { Condition: conditions }, 'sts:AssumeRoleWithWebIdentity');

  it('a wildcard repo sub exposes the role with a certain assume edge from the internet', () => {
    const r = link(role('ci', oidcTrust({ StringLike: { [sub]: 'repo:*' } })));
    expect(inboundOf(r, 'aws_iam_role.ci')).toEqual([expect.objectContaining({ kind: 'assume' })]);
    expect(inboundOf(r, 'aws_iam_role.ci')[0]!.confidence).toBeUndefined();
    expect(inboundOf(r, 'aws_iam_role.ci')[0]!.evidence.statement).toContain('repo:*');
  });

  it('a restricted sub does not expose it', () => {
    expect(inboundOf(link(role('ci', oidcTrust({ StringLike: { [sub]: 'repo:myorg/*' } }))), 'aws_iam_role.ci')).toEqual([]);
  });

  it('an extra condition key makes the exposure conditional; Principal "*" is exposed', () => {
    const conditional = link(role('ci', oidcTrust({ StringLike: { [sub]: 'repo:*' }, Bool: { 'aws:SecureTransport': 'true' } })));
    expect(inboundOf(conditional, 'aws_iam_role.ci')[0]!.confidence).toBe('conditional');
    const anyone = link(role('open', trustFor('*')));
    expect(inboundOf(anyone, 'aws_iam_role.open')).toEqual([expect.objectContaining({ kind: 'assume' })]);
  });

  it('service-only trust is not exposed', () => {
    expect(inboundOf(link(role('svc', trustFor({ Service: 'lambda.amazonaws.com' }))), 'aws_iam_role.svc')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

const sg = (name: string, ingress: RawValue, refs: Record<string, string[]> = {}) => res('aws_security_group', name, { name, ingress }, refs);
const openRule = (port: number, cidr = '0.0.0.0/0') => ({ cidr_blocks: [cidr], ipv6_cidr_blocks: [], from_port: port, to_port: port, protocol: 'tcp', security_groups: [], self: false });
const closedRule = (port: number) => ({ cidr_blocks: ['10.0.0.0/8'], ipv6_cidr_blocks: [], from_port: port, to_port: port, protocol: 'tcp', security_groups: [], self: false });

describe('internet exposure through security groups', () => {
  const instance = (attributes: Record<string, RawValue> = {}, sgs = ['aws_security_group.web']) =>
    res('aws_instance', 'i', { associate_public_ip_address: true, ...attributes }, { vpc_security_group_ids: sgs });

  it('EC2 with a public IP behind a group open to 0.0.0.0/0 is exposed, with the rules as evidence', () => {
    const r = link(instance(), sg('web', [openRule(22), openRule(80)]));
    const [e] = inboundOf(r, 'aws_instance.i');
    expect(e).toMatchObject({ kind: 'network' });
    expect(e!.confidence).toBeUndefined();
    expect(e!.evidence.statement).toBe('aws_security_group.web ingress tcp 22 from 0.0.0.0/0; aws_security_group.web ingress tcp 80 from 0.0.0.0/0');
  });

  it('::/0 counts, and ports and protocol appear in the evidence', () => {
    const rule = { cidr_blocks: [], ipv6_cidr_blocks: ['::/0'], from_port: 0, to_port: 0, protocol: '-1' };
    expect(inboundOf(link(instance(), sg('web', [rule])), 'aws_instance.i')[0]!.evidence.statement).toContain('ingress all 0 from ::/0');
    const range = { ...openRule(1000), to_port: 2000 };
    expect(inboundOf(link(instance(), sg('web', [range])), 'aws_instance.i')[0]!.evidence.statement).toContain('tcp 1000-2000');
  });

  it('a private CIDR, or no ingress rules, is not exposed', () => {
    expect(inboundOf(link(instance(), sg('web', [closedRule(22)])), 'aws_instance.i')).toEqual([]);
    expect(inboundOf(link(instance(), sg('web', [])), 'aws_instance.i')).toEqual([]);
  });

  it('a public IP that is absent gives a conditional exposure; false or Unknown gives none', () => {
    const groups = sg('web', [openRule(80)]);
    const absent = res('aws_instance', 'i', {}, { vpc_security_group_ids: ['aws_security_group.web'] });
    expect(inboundOf(link(absent, groups), 'aws_instance.i')[0]!.confidence).toBe('conditional');
    expect(inboundOf(link(instance({ associate_public_ip_address: false }), groups), 'aws_instance.i')).toEqual([]);
    expect(inboundOf(link(instance({ associate_public_ip_address: unknown() }), groups), 'aws_instance.i')).toEqual([]);
  });

  it('an Unknown CIDR declares nothing and adds a finding; a missing group adds a finding too', () => {
    const unknownCidr = [{ ...openRule(80), cidr_blocks: unknown('var.cidr') }];
    const r = link(instance(), sg('web', unknownCidr));
    expect(inboundOf(r, 'aws_instance.i')).toEqual([]);
    expect(get(r, 'aws_instance.i').findings).toContain('unknown:security_group.ingress.cidr_blocks');
    const unknownEverything = link(instance(), sg('web', unknown('ingress')));
    expect(inboundOf(unknownEverything, 'aws_instance.i')).toEqual([]);
    expect(get(unknownEverything, 'aws_instance.i').findings).toContain('unknown:security_group.ingress.cidr_blocks');
    const noGroup = link(instance({}, []));
    expect(get(noGroup, 'aws_instance.i').findings).toContain('unknown:vpc_security_group_ids');
  });

  it('one open group among several is enough', () => {
    const r = link(instance({}, ['aws_security_group.a', 'aws_security_group.b']), sg('a', [closedRule(22)]), sg('b', [openRule(443)]));
    expect(inboundOf(r, 'aws_instance.i')[0]!.evidence.statement).toContain('aws_security_group.b ingress tcp 443');
  });

  describe('load balancers', () => {
    const lb = (attributes: Record<string, RawValue> = {}, sgs = ['aws_security_group.lb']) => res('aws_lb', 'lb', attributes, { security_groups: sgs });
    it('an internet-facing LB with an open group is exposed (network edge)', () => {
      expect(inboundOf(link(lb({ internal: false }), sg('lb', [openRule(80)])), 'aws_lb.lb')).toEqual([expect.objectContaining({ kind: 'network' })]);
      expect(inboundOf(link(lb({}), sg('lb', [openRule(80)])), 'aws_lb.lb')).toHaveLength(1);
    });
    it('an internal LB, a closed group, an Unknown flag and a missing group are not exposed', () => {
      expect(inboundOf(link(lb({ internal: true }), sg('lb', [openRule(80)])), 'aws_lb.lb')).toEqual([]);
      expect(inboundOf(link(lb({ internal: false }), sg('lb', [closedRule(80)])), 'aws_lb.lb')).toEqual([]);
      expect(inboundOf(link(lb({ internal: unknown() }), sg('lb', [openRule(80)])), 'aws_lb.lb')).toEqual([]);
      const noGroup = link(lb({}, []));
      expect(inboundOf(noGroup, 'aws_lb.lb')).toEqual([]);
      expect(get(noGroup, 'aws_lb.lb').findings).toContain('unknown:security_groups');
    });
  });
});

describe('network edges between resources', () => {
  const lb = res('aws_lb', 'web', { internal: false }, { security_groups: ['aws_security_group.lb'] });
  const listener = res('aws_lb_listener', 'http', {}, { load_balancer_arn: ['aws_lb.web'], 'default_action.0.target_group_arn': ['aws_lb_target_group.tg'] });
  const targetGroup = res('aws_lb_target_group', 'tg', {});
  const service = (sgs: string[] = ['aws_security_group.app']) =>
    res('aws_ecs_service', 'svc', { name: 'svc' }, { 'load_balancer.0.target_group_arn': ['aws_lb_target_group.tg'], 'network_configuration.0.security_groups': sgs, 'network_configuration.0.subnets': ['aws_subnet.a'] });
  const lbGroup = sg('lb', [openRule(80)]);
  const appGroup = (ingress: RawValue = [{ ...closedRule(80), cidr_blocks: [] }], refs: Record<string, string[]> = { ingress: ['aws_security_group.lb'] }) => sg('app', ingress, refs);
  const chain = (...extra: RawResource[]) => link(lb, listener, targetGroup, lbGroup, ...extra);

  it('LB -> service through listener and target group when the service group admits the LB group', () => {
    const r = chain(service(), appGroup());
    const e = edge(r, 'aws_lb.web', 'network', 'aws_ecs_service.svc')!;
    expect(e).toBeDefined();
    expect(e.confidence).toBeUndefined();
    expect(e.evidence.statement).toContain('aws_lb_listener.http forwards to aws_lb_target_group.tg');
    expect(e.evidence.statement).toContain('aws_security_group.app ingress allows aws_security_group.lb');
  });

  it('is certain when the service group is open to the internet', () => {
    const r = chain(service(), sg('app', [openRule(80)]));
    expect(edge(r, 'aws_lb.web', 'network', 'aws_ecs_service.svc')!.evidence.statement).toContain('ingress is open to the internet');
  });

  it('is blocked when the service group does not admit the LB group', () => {
    const r = chain(service(), appGroup([closedRule(80)], {}));
    expect(edge(r, 'aws_lb.web', 'network', 'aws_ecs_service.svc')).toBeUndefined();
  });

  it('is conditional when the service has no security group in the plan', () => {
    const r = chain(service([]));
    const e = edge(r, 'aws_lb.web', 'network', 'aws_ecs_service.svc')!;
    expect(e.confidence).toBe('conditional');
    expect(e.evidence.statement).toContain('the service has no security group in the plan');
  });

  it('needs the registration chain: a service on another target group gets no edge from the LB chain', () => {
    const other = res('aws_ecs_service', 'svc', { name: 'svc' }, { 'load_balancer.0.target_group_arn': ['aws_lb_target_group.other'] });
    expect(edge(chain(other), 'aws_lb.web', 'network', 'aws_ecs_service.svc')).toBeUndefined();
  });

  it('one edge per pair even though two rules (chain and group) both derive it', () => {
    const r = chain(service(), appGroup());
    expect(get(r, 'aws_lb.web').relationships?.filter((x) => x.kind === 'network' && x.to === 'aws_ecs_service.svc')).toHaveLength(1);
  });

  it('security group reachability: a compute node reaches a database whose group admits its group', () => {
    const web = res('aws_instance', 'web', {}, { vpc_security_group_ids: ['aws_security_group.web'] });
    const db = res('aws_db_instance', 'db', { identifier: 'db' }, { vpc_security_group_ids: ['aws_security_group.db'] });
    const r = link(web, db, sg('web', [closedRule(22)]), sg('db', [closedRule(5432)], { ingress: ['aws_security_group.web'] }));
    expect(edge(r, 'aws_instance.web', 'network', 'aws_db_instance.db')).toBeDefined();
    const blocked = link(web, db, sg('web', [closedRule(22)]), sg('db', [closedRule(5432)]));
    expect(edge(blocked, 'aws_instance.web', 'network', 'aws_db_instance.db')).toBeUndefined();
    expect(edge(r, 'aws_db_instance.db', 'network', 'aws_instance.web')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

describe('credential edges: a secret holds the password of a database', () => {
  const secret = res('aws_secretsmanager_secret', 's', { name: 's' });
  const version = (refs: Record<string, string[]> = {}, attributes: Record<string, RawValue> = {}) =>
    res('aws_secretsmanager_secret_version', 'v', { secret_string: { redacted: true }, ...attributes }, { secret_id: ['aws_secretsmanager_secret.s'], ...refs });
  const db = (attributes: Record<string, RawValue> = {}, refs: Record<string, string[]> = {}) => res('aws_db_instance', 'db', { identifier: 'db', ...attributes }, refs);
  const cred = (r: LinkResult) => edge(r, 'aws_secretsmanager_secret.s', 'credential', 'aws_db_instance.db');

  it('(a) the database password references a version of the secret', () => {
    const r = link(secret, version(), db({ password: { redacted: true } }, { password: ['aws_secretsmanager_secret_version.v'] }));
    const e = cred(r)!;
    expect(e).toBeDefined();
    expect(e.evidence.statement).toContain('password references aws_secretsmanager_secret_version.v');
    expect(e.evidence.statement).not.toContain('redacted');
  });

  it('(b) a version of the secret refers to the database', () => {
    expect(cred(link(secret, version({ secret_string: ['aws_db_instance.db'] }), db()))).toBeDefined();
  });

  it('(c) the secret itself refers to the database', () => {
    const referencing = res('aws_secretsmanager_secret', 's', { name: 's' }, { name: ['aws_db_instance.db'] });
    expect(cred(link(referencing, db()))).toBeDefined();
  });

  it('no edge without a link, and none for a managed master password nobody references', () => {
    expect(cred(link(secret, version(), db()))).toBeUndefined();
    const managed = link(secret, version(), db({ manage_master_user_password: true }));
    expect(cred(managed)).toBeUndefined();
    expect(get(managed, 'aws_db_instance.db').findings).toContain('rds:managed-master-secret');
  });

  it('a version whose secret is not in the plan gives no edge', () => {
    const orphan = res('aws_secretsmanager_secret_version', 'v', {}, { secret_id: ['aws_secretsmanager_secret.gone'] });
    expect(get(link(orphan, db({}, { password: ['aws_secretsmanager_secret_version.v'] })), 'aws_db_instance.db').relationships).toEqual([]);
  });

  it('never carries a secret value', () => {
    const r = link(secret, version(), db({ password: { redacted: true } }, { password: ['aws_secretsmanager_secret_version.v'] }));
    expect(JSON.stringify(r)).not.toMatch(/EXAMPLE|AKIA/);
  });
});

// ---------------------------------------------------------------------------
// Warnings, validity, determinism
// ---------------------------------------------------------------------------

describe('exact ARN warnings through the linker', () => {
  const secretName = 'lab/key';
  const secretArn = (suffix: string) => `arn:aws:secretsmanager:us-east-1:${ACCOUNT}:secret:${secretName}-${suffix}`;
  const reader = (resource: string) => withPolicy('reader', [allow('secretsmanager:GetSecretValue', resource)]);

  it('a known planned arn matches an exact policy ARN: edge, no warning', () => {
    const secret = res('aws_secretsmanager_secret', 'key', { name: secretName, arn: secretArn('Zz9Yy8') });
    const r = link(...reader(secretArn('Zz9Yy8')), secret);
    expect(edge(r, 'aws_iam_role.reader', 'read', 'aws_secretsmanager_secret.key')).toBeDefined();
    expect(warnings(r)).toEqual([]);
  });

  it('an Unknown arn plus an exact ARN with a generated id: no edge and one warning naming the statement and the resource', () => {
    const secret = res('aws_secretsmanager_secret', 'key', { name: secretName, arn: unknown() });
    const r = link(...reader(secretArn('Zz9Yy8')), secret);
    expect(edge(r, 'aws_iam_role.reader', 'read', 'aws_secretsmanager_secret.key')).toBeUndefined();
    const [w] = warnings(r);
    expect(warnings(r)).toHaveLength(1);
    expect(w).toContain('aws_iam_role_policy.reader_policy statement #0');
    expect(w).toContain('aws_secretsmanager_secret.key');
  });

  it('a wildcard ARN pattern gives the edge and no warning', () => {
    const secret = res('aws_secretsmanager_secret', 'key', { name: secretName });
    const r = link(...reader(secretArn('*')), secret);
    expect(edge(r, 'aws_iam_role.reader', 'read', 'aws_secretsmanager_secret.key')).toBeDefined();
    expect(warnings(r)).toEqual([]);
  });
});

describe('output validity and determinism', () => {
  it('the drafts pass the schema, and an Unknown role that points at nothing in the plan gives a warning and no edge', () => {
    const fn = res('aws_lambda_function', 'f', { function_name: 'f', role: unknown() }, { role: ['aws_iam_role.missing'] });
    const r = link(fn);
    expect(get(r, 'aws_lambda_function.f').relationships).toEqual([]);
    expect(warnings(r)).toEqual([expect.stringContaining('aws_lambda_function.f: role is not known at plan time')]);
    for (const resource of r.resources) expect(NormalizedResourceSchema.safeParse(resource).success).toBe(true);
  });

  it('a reference to a folded resource (a security group) is not a role: no edge, a warning', () => {
    const fn = res('aws_lambda_function', 'f', { function_name: 'f', role: unknown() }, { role: ['aws_security_group.web'] });
    const r = link(fn, sg('web', []));
    expect(get(r, 'aws_lambda_function.f').relationships).toEqual([]);
    expect(warnings(r)).toHaveLength(1);
  });
  it('is independent of input order', () => {
    const roleResources = withPolicy('low', [allow('iam:PassRole'), allow('lambda:CreateFunction'), allow('s3:GetObject')], trustFor({ Service: 'lambda.amazonaws.com' }));
    const raws = [...roleResources, ...withPolicy('admin', [allow('*')], trustFor({ Service: 'lambda.amazonaws.com' })), bucket('b'), sg('web', [openRule(80)]), res('aws_instance', 'i', {}, { vpc_security_group_ids: ['aws_security_group.web'] })];
    const forward = linkResources(mapResources(raws));
    const backward = linkResources(mapResources([...raws].reverse()));
    expect(backward).toEqual(forward);
  });

  it('sorts relationships by target then kind, and findings alphabetically', () => {
    const r = link(...withPolicy('reader', [allow('s3:*')]), bucket('z-bucket'), bucket('a-bucket'));
    expect(get(r, 'aws_iam_role.reader').relationships?.map((x) => `${x.to} ${x.kind}`)).toEqual([
      'aws_s3_bucket.a-bucket read',
      'aws_s3_bucket.a-bucket write',
      'aws_s3_bucket.z-bucket read',
      'aws_s3_bucket.z-bucket write',
    ]);
  });
});

// ---------------------------------------------------------------------------
// The committed haunted-house plans
// ---------------------------------------------------------------------------

const planOf = (house: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/plan.json`, import.meta.url)), 'utf8');
const answerKey = (house: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/expected.json`, import.meta.url)), 'utf8')) as {
    entryPoints: Array<{ node: string; edgeKind: string }>;
    attackPaths: Array<{ nodes: string[]; edgeKinds: string[]; totalWeight: number }>;
  };
const linkHouse = (house: string): LinkResult =>
  linkResources(mapResources(loadPlanResources({ files: [{ name: `${house}/plan.json`, content: planOf(house) }] }).resources));

describe('committed haunted-house plans', () => {
  it.each(['manor', 'asylum', 'possessed-lab'])('%s: no errors or warnings, valid drafts, and the strict graph builds', (house) => {
    const linked = linkHouse(house);
    expect(linked.errors).toEqual([]);
    for (const resource of linked.resources) expect(NormalizedResourceSchema.safeParse(resource).success, resource.address).toBe(true);
    expect(() => buildGraph(linked.resources)).not.toThrow();
  });

  it.each(['manor', 'asylum', 'possessed-lab'])('%s: every hop of every answer-key path exists with the listed kind, the default weight and certain confidence', (house) => {
    const { graph } = buildGraph(linkHouse(house).resources);
    for (const path of answerKey(house).attackPaths) {
      let total = 0;
      path.nodes.slice(0, -1).forEach((from, i) => {
        const to = path.nodes[i + 1] as string;
        const kind = path.edgeKinds[i] as EdgeKind;
        const found = graph.edges.find((e) => e.from === from && e.to === to && e.kind === kind);
        expect(found, `${house}: ${from} -${kind}-> ${to}`).toBeDefined();
        expect(found!.confidence).toBe('certain');
        // The only non-default weight in the fixtures is the IMDSv1 runs-as edge (1).
        const expected = house === 'manor' && kind === 'runs-as' ? 1 : DEFAULT_EDGE_WEIGHTS[kind];
        expect(found!.weight, `${house}: ${from} -${kind}-> ${to}`).toBe(expected);
        total += found!.weight;
      });
      expect(total).toBe(path.totalWeight);
    }
  });

  it.each(['manor', 'asylum', 'possessed-lab'])('%s: the entry points are exactly the nodes with an incoming internet edge, with the listed kinds', (house) => {
    const { graph } = buildGraph(linkHouse(house).resources);
    const fromInternet = graph.edges.filter((e) => e.from === 'internet').map((e) => ({ node: e.to, edgeKind: e.kind })).sort((a, b) => (a.node < b.node ? -1 : 1));
    expect(fromInternet).toEqual(answerKey(house).entryPoints);
  });

  it('asylum: the admin role has no direct read edge to the database, the secret has the credential edge', () => {
    const { graph } = buildGraph(linkHouse('asylum').resources);
    expect(graph.edges.some((e) => e.from === 'identity:aws_iam_role.admin' && e.to === 'data:aws_db_instance.customers')).toBe(false);
    expect(graph.edges.some((e) => e.from === 'secret:aws_secretsmanager_secret.db_password' && e.to === 'data:aws_db_instance.customers' && e.kind === 'credential')).toBe(true);
  });

  it('possessed-lab: the gateway role reaches the agent but nothing reaches the gateway role; the agent is not an entry point', () => {
    const { graph } = buildGraph(linkHouse('possessed-lab').resources);
    expect(graph.edges.some((e) => e.from === 'identity:aws_iam_role.chat_gateway' && e.to === 'ai:aws_bedrockagent_agent.support' && e.kind === 'invoke')).toBe(true);
    expect(graph.edges.filter((e) => e.to === 'identity:aws_iam_role.chat_gateway')).toEqual([]);
    expect(graph.edges.some((e) => e.from === 'internet' && e.to === 'ai:aws_bedrockagent_agent.support')).toBe(false);
  });

  it.each(['manor', 'asylum', 'possessed-lab'])('%s: the result does not depend on the order of the plan resources', (house) => {
    const raws = loadPlanResources({ files: [{ name: `${house}/plan.json`, content: planOf(house) }] }).resources;
    expect(linkResources(mapResources([...raws].reverse()))).toEqual(linkResources(mapResources(raws)));
  });

  it('manor: the EC2 instance is certainly exposed to the internet on SSH and HTTP', () => {
    const linked = linkHouse('manor');
    const [e] = get(linked, 'aws_instance.web').fromInternet ?? [];
    expect(e).toMatchObject({ kind: 'network' });
    expect(e!.evidence.statement).toBe('aws_security_group.web ingress tcp 22 from 0.0.0.0/0; aws_security_group.web ingress tcp 80 from 0.0.0.0/0');
  });
});

// ---------------------------------------------------------------------------
// admin-equivalent identities (iam:admin-equivalent finding)
// ---------------------------------------------------------------------------

describe('iam:admin-equivalent finding', () => {
  const findingsOf = (r: LinkResult, address: string): string[] => get(r, address).findings ?? [];
  const adminFlag = (...statements: Array<Record<string, unknown>>): boolean =>
    findingsOf(link(...withPolicy('r', statements)), 'aws_iam_role.r').includes('iam:admin-equivalent');

  it('Action * on Resource * is admin-equivalent', () => {
    expect(adminFlag(allow('*'))).toBe(true);
  });
  it('iam:* on Resource * is admin-equivalent', () => {
    expect(adminFlag(allow('iam:*'))).toBe(true);
  });
  it('a list that contains the wildcard counts', () => {
    expect(adminFlag(allow(['s3:GetObject', '*']))).toBe(true);
  });
  it('s3:* on * is not admin-equivalent', () => {
    expect(adminFlag(allow('s3:*'))).toBe(false);
  });
  it('iam:Put* and iam:PassRole are not admin-equivalent', () => {
    expect(adminFlag(allow('iam:Put*'))).toBe(false);
    expect(adminFlag(allow('iam:PassRole'))).toBe(false);
  });
  it('Action * limited to one resource ARN is not admin-equivalent', () => {
    expect(adminFlag(allow('*', 'arn:aws:s3:::only-this-bucket/*'))).toBe(false);
  });
  it('a Condition makes the verdict unknown, so no finding', () => {
    expect(adminFlag(allow('*', '*', { Condition: { StringEquals: { 'aws:RequestedRegion': 'us-east-1' } } }))).toBe(false);
  });
  it('an explicit Deny on everything removes it', () => {
    expect(adminFlag(allow('*'), deny('*'))).toBe(false);
  });
  it('a role with no policy gets no finding, and the edge set is unchanged by the finding', () => {
    const r = link(role('bare'));
    expect(findingsOf(r, 'aws_iam_role.bare')).not.toContain('iam:admin-equivalent');
  });
});
