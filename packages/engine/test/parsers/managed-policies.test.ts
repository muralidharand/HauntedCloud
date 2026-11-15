import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allows, buildGraph, mapAndLink } from '../../src/index';
import { AWS_MANAGED_ARN_PREFIX, AWS_MANAGED_POLICIES, awsManagedPolicy, awsManagedStatements, isAwsManagedArn } from '../../src/parsers/iam/aws-managed';
import { parsePolicyDocument } from '../../src/parsers/iam/policy';
import { linkResources, type LinkResult } from '../../src/parsers/aws/linker';
import { mapResources } from '../../src/parsers/aws/mapper';
import type { RawResource, RawValue } from '../../src/parsers/types';

// ---------------------------------------------------------------------------
// Builders (same style as linker.test.ts)
// ---------------------------------------------------------------------------
const unknown = (ref = 'x'): RawValue => ({ unknown: true, ref, refs: [] });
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
const findingsOf = (r: LinkResult, address: string): string[] => get(r, address).findings ?? [];
const warnings = (r: LinkResult): string[] => r.errors.filter((e) => e.severity === 'warning').map((e) => e.message);

const TRUST = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'ec2.amazonaws.com' }, Action: 'sts:AssumeRole' }] });
const policyDoc = (...statements: Array<Record<string, unknown>>): string => JSON.stringify({ Version: '2012-10-17', Statement: statements });

const role = (name: string) => res('aws_iam_role', name, { name, assume_role_policy: TRUST });
const user = (name: string) => res('aws_iam_user', name, { name });
const roleAttachment = (name: string, roleName: string, policyArn: RawValue, refs: Record<string, string[]> = {}) =>
  res('aws_iam_role_policy_attachment', name, { role: roleName, policy_arn: policyArn }, { role: [`aws_iam_role.${roleName}`], ...refs });
const userAttachment = (name: string, userName: string, policyArn: RawValue) =>
  res('aws_iam_user_policy_attachment', name, { user: userName, policy_arn: policyArn }, { user: [`aws_iam_user.${userName}`] });
const managed = (name: string): string => `${AWS_MANAGED_ARN_PREFIX}${name}`;

const bucket = res('aws_s3_bucket', 'customers', { bucket: 'customers', tags: { data_classification: 'pii' } });
const secret = res('aws_secretsmanager_secret', 'keys', { name: 'keys' });
const table = res('aws_dynamodb_table', 'orders', { name: 'orders' });
const targets = [bucket, secret, table];

const B = 'aws_s3_bucket.customers';
const S = 'aws_secretsmanager_secret.keys';
const T = 'aws_dynamodb_table.orders';
const ADMIN = 'iam:admin-equivalent';

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------
describe('aws-managed.ts: the bundled table', () => {
  const NAMES = [
    'AWSLambda_FullAccess',
    'AdministratorAccess',
    'AmazonDynamoDBFullAccess',
    'AmazonEC2FullAccess',
    'AmazonS3FullAccess',
    'AmazonS3ReadOnlyAccess',
    'IAMFullAccess',
    'PowerUserAccess',
    'ReadOnlyAccess',
    'SecretsManagerReadWrite',
  ];

  it('holds exactly the ten policies of the task', () => {
    expect(Object.keys(AWS_MANAGED_POLICIES).sort()).toEqual(NAMES);
  });

  it('every entry has its name, a version, an edited time and a document that parses without errors', () => {
    for (const [key, policy] of Object.entries(AWS_MANAGED_POLICIES)) {
      expect(policy.name).toBe(key);
      expect(policy.version, key).toMatch(/^v\d+$/);
      expect(policy.edited, key).toMatch(/^[A-Z][a-z]+ \d{1,2}, \d{4}, \d{2}:\d{2} UTC$/);
      const parsed = parsePolicyDocument(policy.document, { file: 'x', line: 0 }, 'test');
      expect(parsed.errors, key).toEqual([]);
      expect(parsed.statements.length, key).toBeGreaterThan(0);
    }
  });

  it('the header comment records the verification date and the source of the table', () => {
    const source = readFileSync(fileURLToPath(new URL('../../src/parsers/iam/aws-managed.ts', import.meta.url)), 'utf8');
    expect(source).toMatch(/Verified on 20\d\d-\d\d-\d\d against the AWS Documentation MCP server/);
    for (const name of NAMES) expect(source, name).toContain(name);
  });

  it('knows an ARN, ignores one that is not an AWS managed policy, and returns undefined for a policy not in the table', () => {
    expect(isAwsManagedArn(managed('Anything'))).toBe(true);
    expect(isAwsManagedArn('arn:aws:iam::123456789012:policy/Anything')).toBe(false);
    expect(awsManagedPolicy(managed('AdministratorAccess'))?.name).toBe('AdministratorAccess');
    expect(awsManagedPolicy(managed('AmazonSQSFullAccess'))).toBeUndefined();
    expect(awsManagedPolicy(managed('toString'))).toBeUndefined();
    expect(awsManagedPolicy('arn:aws:iam::123456789012:policy/AdministratorAccess')).toBeUndefined();
    expect(awsManagedStatements(managed('AmazonSQSFullAccess'), { file: 'x', line: 1 })).toBeUndefined();
  });

  it('the statements point at the attachment that brought them, and parsing is repeatable', () => {
    const first = awsManagedStatements(managed('AdministratorAccess'), { file: 'a.json', line: 3 })!;
    const second = awsManagedStatements(managed('AdministratorAccess'), { file: 'b.json', line: 9 })!;
    expect(first[0]!.source).toEqual({ file: 'a.json', line: 3 });
    expect(second[0]!.source).toEqual({ file: 'b.json', line: 9 });
    expect(first[0]).toMatchObject({ effect: 'Allow', actions: ['*'], resources: ['*'] });
  });

  it('what each policy grants, through allows(): the documents mean what the AWS pages say', () => {
    const verdict = (name: string, action: string, resource = '*') => allows(awsManagedStatements(managed(name), { file: 'x', line: 0 })!, action, resource);
    expect(verdict('AdministratorAccess', 'anything:AtAll')).toBe('allow');
    expect(verdict('IAMFullAccess', 'iam:AttachRolePolicy')).toBe('allow');
    expect(verdict('IAMFullAccess', 's3:GetObject')).toBe('deny');
    expect(verdict('AmazonS3FullAccess', 's3:PutObject')).toBe('allow');
    expect(verdict('AmazonS3ReadOnlyAccess', 's3:GetObject')).toBe('allow');
    expect(verdict('AmazonS3ReadOnlyAccess', 's3:PutObject')).toBe('deny');
    expect(verdict('AmazonDynamoDBFullAccess', 'dynamodb:GetItem')).toBe('allow');
    expect(verdict('AmazonDynamoDBFullAccess', 's3:GetObject')).toBe('deny');
    expect(verdict('SecretsManagerReadWrite', 'secretsmanager:GetSecretValue')).toBe('allow');
    expect(verdict('AmazonEC2FullAccess', 'ec2:RunInstances')).toBe('allow');
    expect(verdict('AmazonEC2FullAccess', 's3:GetObject')).toBe('deny');
    expect(verdict('AWSLambda_FullAccess', 'lambda:InvokeFunction')).toBe('allow');
    // PowerUserAccess is everything except IAM, organizations and account (NotAction)
    expect(verdict('PowerUserAccess', 's3:GetObject')).toBe('allow');
    expect(verdict('PowerUserAccess', 'iam:CreateAccessKey')).toBe('deny');
    expect(verdict('PowerUserAccess', 'iam:*')).toBe('deny');
    // ReadOnlyAccess reads S3 and DynamoDB, but not secret values
    expect(verdict('ReadOnlyAccess', 's3:GetObject')).toBe('allow');
    expect(verdict('ReadOnlyAccess', 'dynamodb:GetItem')).toBe('allow');
    expect(verdict('ReadOnlyAccess', 'secretsmanager:GetSecretValue')).toBe('deny');
    expect(verdict('ReadOnlyAccess', 's3:PutObject')).toBe('deny');
  });
});

// ---------------------------------------------------------------------------
// Attachments in the linker
// ---------------------------------------------------------------------------
describe('a role with only AdministratorAccess attached', () => {
  const r = link(role('app'), roleAttachment('admin', 'app', managed('AdministratorAccess')), ...targets);

  it('is admin-equivalent', () => {
    expect(findingsOf(r, 'aws_iam_role.app')).toContain(ADMIN);
  });
  it('gets certain read edges to the bucket, the secret and the table, with evidence that names the attachment and the policy', () => {
    for (const target of [B, S, T]) {
      const e = edge(r, 'aws_iam_role.app', 'read', target);
      expect(e, target).toBeDefined();
      expect(e!.confidence, target).toBeUndefined(); // certain
      expect(e!.evidence.statement).toContain('aws_iam_role_policy_attachment.admin');
      expect(e!.evidence.statement).toContain('AdministratorAccess');
    }
  });
  it('raises no warning and no unknown finding', () => {
    expect(warnings(r)).toEqual([]);
    expect(findingsOf(r, 'aws_iam_role.app').filter((f) => f.startsWith('unknown:'))).toEqual([]);
  });
});

describe('a role with a customer managed policy attached', () => {
  const customer = res('aws_iam_policy', 'readers', { name: 'readers', policy: policyDoc({ Effect: 'Allow', Action: 's3:GetObject', Resource: '*' }) });

  it('gets the statements through a reference (the ARN is unknown at plan time)', () => {
    const r = link(role('app'), customer, roleAttachment('attach', 'app', unknown('aws_iam_policy.readers.arn'), { policy_arn: ['aws_iam_policy.readers'] }), ...targets);
    expect(edge(r, 'aws_iam_role.app', 'read', B)).toBeDefined();
    expect(edge(r, 'aws_iam_role.app', 'read', B)!.evidence.statement).toContain('aws_iam_policy.readers (attached by aws_iam_role_policy_attachment.attach)');
    expect(edge(r, 'aws_iam_role.app', 'read', S)).toBeUndefined();
    expect(edge(r, 'aws_iam_role.app', 'read', T)).toBeUndefined();
    expect(findingsOf(r, 'aws_iam_role.app')).not.toContain(ADMIN);
    expect(warnings(r)).toEqual([]);
  });

  it('gets the statements through the literal ARN of a policy in the plan', () => {
    const r = link(role('app'), customer, roleAttachment('attach', 'app', 'arn:aws:iam::123456789012:policy/readers'), ...targets);
    expect(edge(r, 'aws_iam_role.app', 'read', B)).toBeDefined();
    expect(warnings(r)).toEqual([]);
  });

  it('the customer policy is its own policy node', () => {
    const r = link(role('app'), customer, roleAttachment('attach', 'app', unknown(), { policy_arn: ['aws_iam_policy.readers'] }));
    expect(get(r, 'aws_iam_policy.readers')).toMatchObject({ type: 'policy', subtype: 'managed' });
  });

  it('an attached policy that grants * on * makes the role admin-equivalent', () => {
    const wide = res('aws_iam_policy', 'wide', { name: 'wide', policy: policyDoc({ Effect: 'Allow', Action: '*', Resource: '*' }) });
    const r = link(role('app'), wide, roleAttachment('attach', 'app', unknown(), { policy_arn: ['aws_iam_policy.wide'] }), ...targets);
    expect(findingsOf(r, 'aws_iam_role.app')).toContain(ADMIN);
    expect(edge(r, 'aws_iam_role.app', 'read', S)).toBeDefined();
  });

  it('adds to what an inline policy already grants', () => {
    const r1 = role('app');
    const inline = res('aws_iam_role_policy', 'own', { name: 'own', policy: policyDoc({ Effect: 'Allow', Action: 'dynamodb:GetItem', Resource: '*' }), role: unknown() }, { role: [r1.address] });
    const r = link(r1, inline, customer, roleAttachment('attach', 'app', unknown(), { policy_arn: ['aws_iam_policy.readers'] }), ...targets);
    expect(edge(r, 'aws_iam_role.app', 'read', T)).toBeDefined();
    expect(edge(r, 'aws_iam_role.app', 'read', B)).toBeDefined();
  });

  it('a customer policy whose document is unknown at plan time marks the role with unknown:policy', () => {
    const later = res('aws_iam_policy', 'later', { name: 'later', policy: unknown('data.aws_iam_policy_document.x.json') });
    const r = link(role('app'), later, roleAttachment('attach', 'app', unknown(), { policy_arn: ['aws_iam_policy.later'] }), ...targets);
    expect(findingsOf(r, 'aws_iam_role.app')).toContain('unknown:policy');
  });
});

describe('a user with managed policies attached', () => {
  it('gets the statements of an AWS managed policy and has read edges', () => {
    const r = link(user('bob'), userAttachment('bob_s3', 'bob', managed('AmazonS3ReadOnlyAccess')), ...targets);
    expect(get(r, 'aws_iam_user.bob')).toMatchObject({ type: 'identity', subtype: 'user' });
    expect(edge(r, 'aws_iam_user.bob', 'read', B)).toBeDefined();
    expect(edge(r, 'aws_iam_user.bob', 'read', S)).toBeUndefined();
    expect(warnings(r)).toEqual([]);
  });

  it('a user with AdministratorAccess is admin-equivalent', () => {
    const r = link(user('bob'), userAttachment('bob_admin', 'bob', managed('AdministratorAccess')), ...targets);
    expect(findingsOf(r, 'aws_iam_user.bob')).toContain(ADMIN);
    expect(edge(r, 'aws_iam_user.bob', 'read', S)).toBeDefined();
  });

  it('a user can assume a role whose trust names the account, and a customer policy can attach to a user', () => {
    const customer = res('aws_iam_policy', 'readers', { name: 'readers', policy: policyDoc({ Effect: 'Allow', Action: 'sts:AssumeRole', Resource: '*' }) });
    const target = res('aws_iam_role', 'deploy', { name: 'deploy', assume_role_policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::123456789012:root' }, Action: 'sts:AssumeRole' }] }) });
    const attach = res('aws_iam_user_policy_attachment', 'bob_assume', { user: 'bob', policy_arn: unknown() }, { user: ['aws_iam_user.bob'], policy_arn: ['aws_iam_policy.readers'] });
    const r = link(user('bob'), customer, attach, target);
    expect(edge(r, 'aws_iam_user.bob', 'assume', 'aws_iam_role.deploy')).toBeDefined();
  });
});

describe('an AWS managed policy that is not in the table', () => {
  const r = link(role('app'), roleAttachment('sqs', 'app', managed('AmazonSQSFullAccess')), ...targets);

  it('gives a warning that names the attachment, the policy and the role', () => {
    expect(warnings(r)).toHaveLength(1);
    const [w] = warnings(r);
    expect(w).toContain('aws_iam_role_policy_attachment.sqs');
    expect(w).toContain('arn:aws:iam::aws:policy/AmazonSQSFullAccess');
    expect(w).toContain('aws_iam_role.app');
    expect(w).toContain('not in the bundled table');
  });
  it('puts unknown:managed-policy on the role', () => {
    expect(findingsOf(r, 'aws_iam_role.app')).toContain('unknown:managed-policy');
  });
  it('never treats the role as having zero permissions silently, and never invents permissions', () => {
    expect(findingsOf(r, 'aws_iam_role.app')).not.toContain(ADMIN);
    expect(edge(r, 'aws_iam_role.app', 'read', B)).toBeUndefined();
  });
  it('permissions the role has from other policies still count', () => {
    const other = link(role('app'), roleAttachment('sqs', 'app', managed('AmazonSQSFullAccess')), roleAttachment('s3', 'app', managed('AmazonS3FullAccess')), ...targets);
    expect(edge(other, 'aws_iam_role.app', 'read', B)).toBeDefined();
    expect(findingsOf(other, 'aws_iam_role.app')).toContain('unknown:managed-policy');
  });
});

describe('other attachments that cannot be resolved are unknown too', () => {
  it('a customer managed policy that is not in the plan', () => {
    const r = link(role('app'), roleAttachment('far', 'app', 'arn:aws:iam::999999999999:policy/elsewhere'), ...targets);
    expect(findingsOf(r, 'aws_iam_role.app')).toContain('unknown:managed-policy');
    expect(warnings(r).join('\n')).toContain('not a policy in the plan');
  });
  it('a policy_arn that is unknown at plan time and has no reference', () => {
    const r = link(role('app'), roleAttachment('later', 'app', unknown('var.policy')), ...targets);
    expect(findingsOf(r, 'aws_iam_role.app')).toContain('unknown:managed-policy');
    expect(warnings(r).join('\n')).toContain('not known at plan time');
  });
  it('an attachment whose role is not in the plan is a warning, not a silent drop', () => {
    const r = link(res('aws_iam_role_policy_attachment', 'orphan', { role: 'ghost', policy_arn: managed('AdministratorAccess') }));
    expect(warnings(r).join('\n')).toContain('aws_iam_role_policy_attachment.orphan');
    expect(warnings(r).join('\n')).toContain('not a resource in the plan');
  });
});

describe('how much permission each AWS managed policy gives (the admin finding and the read edges)', () => {
  const cases: Array<[string, boolean, { b: boolean; s: boolean; t: boolean }]> = [
    ['AdministratorAccess', true, { b: true, s: true, t: true }],
    ['IAMFullAccess', true, { b: false, s: false, t: false }],
    ['PowerUserAccess', false, { b: true, s: true, t: true }],
    ['ReadOnlyAccess', false, { b: true, s: false, t: true }],
    ['AmazonS3FullAccess', false, { b: true, s: false, t: false }],
    ['AmazonS3ReadOnlyAccess', false, { b: true, s: false, t: false }],
    ['AmazonDynamoDBFullAccess', false, { b: false, s: false, t: true }],
    ['SecretsManagerReadWrite', false, { b: false, s: true, t: false }],
    ['AWSLambda_FullAccess', false, { b: false, s: false, t: false }],
    ['AmazonEC2FullAccess', false, { b: false, s: false, t: false }],
  ];
  for (const [name, admin, reads] of cases) {
    it(`${name}: admin-equivalent ${admin}, reads bucket ${reads.b}, secret ${reads.s}, table ${reads.t}`, () => {
      const r = link(role('app'), roleAttachment('p', 'app', managed(name)), ...targets);
      expect(findingsOf(r, 'aws_iam_role.app').includes(ADMIN)).toBe(admin);
      expect(edge(r, 'aws_iam_role.app', 'read', B) !== undefined).toBe(reads.b);
      expect(edge(r, 'aws_iam_role.app', 'read', S) !== undefined).toBe(reads.s);
      expect(edge(r, 'aws_iam_role.app', 'read', T) !== undefined).toBe(reads.t);
    });
  }
});

describe('evidence stays short for policies with thousands of actions', () => {
  it('ReadOnlyAccess evidence lists a few actions and how many more', () => {
    const r = link(role('app'), roleAttachment('ro', 'app', managed('ReadOnlyAccess')), ...targets);
    const statement = edge(r, 'aws_iam_role.app', 'read', B)!.evidence.statement;
    expect(statement.length).toBeLessThan(600);
    expect(statement).toMatch(/\(and \d+ more\)/);
  });
});

// ---------------------------------------------------------------------------
// End to end: the graph the scan builds
// ---------------------------------------------------------------------------
describe('through mapAndLink and the graph builder', () => {
  it('a role with only AdministratorAccess has read edges to the crown jewels in the graph, and the finding on its node', () => {
    const web = res('aws_instance', 'web', { associate_public_ip_address: true, iam_instance_profile: 'p' }, { iam_instance_profile: ['aws_iam_instance_profile.p'] });
    const profile = res('aws_iam_instance_profile', 'p', { name: 'p', role: unknown() }, { role: ['aws_iam_role.app'] });
    const sg = res('aws_security_group', 'web', { ingress: [{ protocol: 'tcp', from_port: 22, to_port: 22, cidr_blocks: ['0.0.0.0/0'], ipv6_cidr_blocks: [] }] });
    const web2 = { ...web, refs: { ...web.refs, vpc_security_group_ids: ['aws_security_group.web'] } };
    const resources = mapAndLink([web2, profile, sg, role('app'), roleAttachment('admin', 'app', managed('AdministratorAccess')), ...targets]);
    expect(resources.errors.filter((e) => e.severity === 'error')).toEqual([]);
    const { graph } = buildGraph(resources.resources);
    const app = graph.nodes.find((n) => n.id === 'identity:aws_iam_role.app')!;
    expect(app.findings).toContain(ADMIN);
    const reads = graph.edges.filter((e) => e.from === 'identity:aws_iam_role.app' && e.kind === 'read').map((e) => e.to).sort();
    expect(reads).toEqual(['data:aws_dynamodb_table.orders', 'data:aws_s3_bucket.customers', 'secret:aws_secretsmanager_secret.keys']);
  });
});
