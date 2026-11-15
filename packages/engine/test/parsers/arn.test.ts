import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allows, parsePolicyDocument, type PolicyStatement } from '../../src/index';
import {
  DEFAULT_ACCOUNT,
  dbUserArn,
  exactArnWarnings,
  makeArnContext,
  regionOf,
  resolveArn,
  type ArnContext,
  type ResolvedResourceArn,
} from '../../src/parsers/aws/arn';
import { loadPlanResources } from '../../src/parsers/terraform-plan';
import { valueAt, type RawResource, type RawValue } from '../../src/parsers/types';

const unknown = (ref = 'x'): RawValue => ({ unknown: true, ref, refs: [] });
const res = (awsType: string, attributes: Record<string, RawValue>, extra: Partial<RawResource> = {}): RawResource => ({
  address: `${awsType}.x`,
  awsType,
  attributes,
  refs: {},
  source: { file: 'plan.json', line: 0 },
  ...extra,
});
const policy = (...statements: Array<Record<string, unknown>>): PolicyStatement[] =>
  parsePolicyDocument({ Version: '2012-10-17', Statement: statements }, { file: 'p.json', line: 0 }).statements;
const ctx: ArnContext = { account: '123456789012', warnings: [] };

describe('makeArnContext: account detection', () => {
  it('uses the default account when no policy mentions one', () => {
    expect(makeArnContext([policy({ Effect: 'Allow', Action: '*', Resource: '*' })])).toEqual({ account: DEFAULT_ACCOUNT, warnings: [] });
    expect(makeArnContext([])).toEqual({ account: DEFAULT_ACCOUNT, warnings: [] });
  });

  it('uses the single account found in resources, principals or actions', () => {
    const byResource = policy({ Effect: 'Allow', Action: 'sts:AssumeRole', Resource: 'arn:aws:iam::210987654321:role/r' });
    expect(makeArnContext([byResource]).account).toBe('210987654321');
    const byPrincipal = policy({ Effect: 'Allow', Action: 'sts:AssumeRole', Principal: { AWS: 'arn:aws:iam::111111111111:root' } });
    expect(makeArnContext([byPrincipal]).account).toBe('111111111111');
  });

  it('ignores ARNs without an account (S3) and non-ARN twelve-digit numbers', () => {
    const p = policy({ Effect: 'Allow', Action: '*', Resource: ['arn:aws:s3:::123456789012', 'arn:aws:s3:::b/123456789012'] });
    expect(makeArnContext([p]).account).toBe(DEFAULT_ACCOUNT);
  });

  it('with several accounts picks the most frequent (ties: lowest) and warns', () => {
    const p = policy(
      { Effect: 'Allow', Action: '*', Resource: ['arn:aws:iam::222222222222:role/a', 'arn:aws:iam::222222222222:role/b', 'arn:aws:iam::111111111111:role/c'] },
    );
    const c = makeArnContext([p]);
    expect(c.account).toBe('222222222222');
    expect(c.warnings).toHaveLength(1);
    expect(c.warnings[0]).toMatchObject({ severity: 'warning' });
    expect(c.warnings[0]!.message).toMatch(/111111111111, 222222222222/);

    const tie = policy({ Effect: 'Allow', Action: '*', Resource: ['arn:aws:iam::222222222222:role/a', 'arn:aws:iam::111111111111:role/c'] });
    expect(makeArnContext([tie]).account).toBe('111111111111');
  });

  it('prefers the accountId option, and ignores an invalid one with a warning', () => {
    const p = policy({ Effect: 'Allow', Action: '*', Resource: 'arn:aws:iam::111111111111:role/a' });
    expect(makeArnContext([p], { accountId: '999999999999' })).toEqual({ account: '999999999999', warnings: [] });
    const bad = makeArnContext([p], { accountId: 'abc' });
    expect(bad.account).toBe('111111111111');
    expect(bad.warnings).toHaveLength(1);
  });
});

describe('regionOf', () => {
  it('uses the resource region, then the provider region, then us-east-1', () => {
    expect(regionOf(res('aws_x', { region: 'eu-west-1' }, { providerRegion: 'ap-south-1' }))).toBe('eu-west-1');
    expect(regionOf(res('aws_x', {}, { providerRegion: 'ap-south-1' }))).toBe('ap-south-1');
    expect(regionOf(res('aws_x', { region: unknown() }, { providerRegion: 'ap-south-1' }))).toBe('ap-south-1');
    expect(regionOf(res('aws_x', { region: '' }))).toBe('us-east-1');
    expect(regionOf(res('aws_x', {}))).toBe('us-east-1');
  });
});

describe('resolveArn: planned value first', () => {
  it('uses a known planned arn and never overrides it with a synthesized one', () => {
    const r = res('aws_secretsmanager_secret', { name: 'lab/key', arn: 'arn:aws:secretsmanager:eu-west-1:999999999999:secret:lab/key-Zz9Yy8' });
    expect(resolveArn(r, ctx)).toEqual({ arn: 'arn:aws:secretsmanager:eu-west-1:999999999999:secret:lab/key-Zz9Yy8', source: 'planned' });
  });

  it('reads the Bedrock agent ARN from agent_arn', () => {
    const r = res('aws_bedrockagent_agent', { agent_arn: 'arn:aws:bedrock:us-east-1:1:agent/ABCDEFGHIJ', arn: 'wrong' });
    expect(resolveArn(r, ctx)).toEqual({ arn: 'arn:aws:bedrock:us-east-1:1:agent/ABCDEFGHIJ', source: 'planned' });
  });

  it('synthesizes when arn is absent, Unknown, redacted, empty or not a string', () => {
    for (const arn of [undefined, unknown('aws_x.y.arn'), { redacted: true } as RawValue, '', 5 as unknown as RawValue, null]) {
      const attributes: Record<string, RawValue> = { name: 'my-role' };
      if (arn !== undefined) attributes.arn = arn;
      expect(resolveArn(res('aws_iam_role', attributes), ctx), String(JSON.stringify(arn))).toEqual({
        arn: 'arn:aws:iam::123456789012:role/my-role',
        source: 'synthesized',
      });
    }
  });
});

describe('resolveArn: synthesized shapes', () => {
  const r = (awsType: string, attributes: Record<string, RawValue>, extra?: Partial<RawResource>) => resolveArn(res(awsType, attributes, extra), ctx);

  it('IAM role, user and instance profile include the path', () => {
    expect(r('aws_iam_role', { name: 'web' })!.arn).toBe('arn:aws:iam::123456789012:role/web');
    expect(r('aws_iam_role', { name: 'web', path: '/svc/' })!.arn).toBe('arn:aws:iam::123456789012:role/svc/web');
    expect(r('aws_iam_role', { name: 'web', path: '/svc' })!.arn).toBe('arn:aws:iam::123456789012:role/svc/web');
    expect(r('aws_iam_user', { name: 'bob' })!.arn).toBe('arn:aws:iam::123456789012:user/bob');
    expect(r('aws_iam_policy', { name: 'p', path: '/team/' })!.arn).toBe('arn:aws:iam::123456789012:policy/team/p');
    expect(r('aws_iam_instance_profile', { name: 'p' })!.arn).toBe('arn:aws:iam::123456789012:instance-profile/p');
  });

  it('S3, Lambda, DynamoDB and RDS use the right service, region and account', () => {
    expect(r('aws_s3_bucket', { bucket: 'my-bucket' })!.arn).toBe('arn:aws:s3:::my-bucket');
    expect(r('aws_lambda_function', { function_name: 'api', region: 'eu-west-1' })!.arn).toBe('arn:aws:lambda:eu-west-1:123456789012:function:api');
    expect(r('aws_dynamodb_table', { name: 'orders' }, { providerRegion: 'ap-south-1' })!.arn).toBe('arn:aws:dynamodb:ap-south-1:123456789012:table/orders');
    expect(r('aws_db_instance', { identifier: 'db1' })!.arn).toBe('arn:aws:rds:us-east-1:123456789012:db:db1');
  });

  it('secrets, agents and keys carry a placeholder generated id and a stem', () => {
    expect(r('aws_secretsmanager_secret', { name: 'lab/prod/partner-keys' })).toEqual({
      arn: 'arn:aws:secretsmanager:us-east-1:123456789012:secret:lab/prod/partner-keys-AAAAAA',
      source: 'synthesized',
      stem: 'arn:aws:secretsmanager:us-east-1:123456789012:secret:lab/prod/partner-keys-',
    });
    expect(r('aws_bedrockagent_agent', {})).toMatchObject({ arn: 'arn:aws:bedrock:us-east-1:123456789012:agent/AAAAAAAAAA', stem: 'arn:aws:bedrock:us-east-1:123456789012:agent/' });
    expect(r('aws_kms_key', {})).toMatchObject({ stem: 'arn:aws:kms:us-east-1:123456789012:key/' });
  });

  it('returns undefined when the name is not known (name_prefix, Unknown) or the type has no ARN shape', () => {
    expect(r('aws_iam_role', { name_prefix: 'x-' })).toBeUndefined();
    expect(r('aws_iam_role', { name: unknown() })).toBeUndefined();
    expect(r('aws_s3_bucket', { bucket_prefix: 'x-' })).toBeUndefined();
    expect(r('aws_secretsmanager_secret', { name: unknown() })).toBeUndefined();
    expect(r('aws_ecs_service', { name: 's' })).toBeUndefined();
    expect(r('aws_security_group', {})).toBeUndefined();
  });

  it('matches the literal ARNs used in the haunted-house policies', () => {
    expect(r('aws_iam_role', { name: 'lab-deploy-role' })!.arn).toBe('arn:aws:iam::123456789012:role/lab-deploy-role');
    expect(r('aws_dynamodb_table', { name: 'lab-orders' }, { providerRegion: 'us-east-1' })!.arn).toBe('arn:aws:dynamodb:us-east-1:123456789012:table/lab-orders');
    expect(r('aws_s3_bucket', { bucket: 'possessed-lab-customer-data-example' })!.arn).toBe('arn:aws:s3:::possessed-lab-customer-data-example');
  });
});

describe('dbUserArn', () => {
  it('uses the planned resource_id when known, a placeholder otherwise', () => {
    const planned = dbUserArn(res('aws_db_instance', { username: 'app', resource_id: 'db-REAL123' }), ctx);
    expect(planned).toEqual({ arn: 'arn:aws:rds-db:us-east-1:123456789012:dbuser:db-REAL123/app', source: 'planned' });
    const synthesized = dbUserArn(res('aws_db_instance', { username: 'app' }), ctx);
    expect(synthesized.source).toBe('synthesized');
    expect(synthesized.arn).toMatch(/dbuser:db-A+\/app$/);
    expect(synthesized.stem).toBe('arn:aws:rds-db:us-east-1:123456789012:dbuser:');
  });
});

describe('exactArnWarnings', () => {
  const secretName = 'lab/prod/partner-keys';
  const secretArn = (suffix: string) => `arn:aws:secretsmanager:us-east-1:123456789012:secret:${secretName}-${suffix}`;
  const read = (resource: string | string[], extra: Record<string, unknown> = {}) => ({
    Sid: 'ReadKeys',
    Effect: 'Allow',
    Action: 'secretsmanager:GetSecretValue',
    Resource: resource,
    ...extra,
  });
  const resolvedFor = (raw: RawResource): ResolvedResourceArn[] => [{ address: raw.address, resolved: resolveArn(raw, ctx)! }];

  it('known planned arn + exact-ARN policy: the edge matches and there is no warning', () => {
    const raw = res('aws_secretsmanager_secret', { name: secretName, arn: secretArn('Zz9Yy8') }, { address: 'aws_secretsmanager_secret.partner' });
    const resolved = resolvedFor(raw);
    const statements = policy(read(secretArn('Zz9Yy8')));
    expect(resolved[0]!.resolved.source).toBe('planned');
    expect(allows(statements, 'secretsmanager:GetSecretValue', resolved[0]!.resolved.arn)).toBe('allow');
    expect(exactArnWarnings(resolved, [{ owner: 'aws_iam_role_policy.task', statements }])).toEqual([]);
  });

  it('unknown arn + exact ARN containing a generated id: no match, and one warning naming the statement and the resource', () => {
    const raw = res('aws_secretsmanager_secret', { name: secretName, arn: unknown('aws_secretsmanager_secret.partner.arn') }, { address: 'aws_secretsmanager_secret.partner' });
    const resolved = resolvedFor(raw);
    const statements = policy(read(secretArn('Zz9Yy8')));
    expect(resolved[0]!.resolved.source).toBe('synthesized');
    expect(allows(statements, 'secretsmanager:GetSecretValue', resolved[0]!.resolved.arn)).toBe('deny');
    const warnings = exactArnWarnings(resolved, [{ owner: 'aws_iam_role_policy.task', statements }]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ severity: 'warning', file: 'p.json' });
    expect(warnings[0]!.message).toContain('aws_iam_role_policy.task');
    expect(warnings[0]!.message).toContain('"ReadKeys"');
    expect(warnings[0]!.message).toContain('aws_secretsmanager_secret.partner');
    expect(warnings[0]!.message).toContain(secretArn('Zz9Yy8'));
  });

  it('labels a statement without a Sid by its position', () => {
    const raw = res('aws_secretsmanager_secret', { name: secretName }, { address: 'aws_secretsmanager_secret.partner' });
    const statements = policy({ Effect: 'Allow', Action: '*', Resource: '*' }, { Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: secretArn('Zz9Yy8') });
    const [w] = exactArnWarnings(resolvedFor(raw), [{ owner: 'p', statements }]);
    expect(w!.message).toContain('statement #1');
  });

  it('a wildcard pattern matches the synthesized ARN and raises no warning', () => {
    const raw = res('aws_secretsmanager_secret', { name: secretName }, { address: 'aws_secretsmanager_secret.partner' });
    const resolved = resolvedFor(raw);
    const statements = policy(read(`arn:aws:secretsmanager:us-east-1:123456789012:secret:${secretName}-*`));
    expect(allows(statements, 'secretsmanager:GetSecretValue', resolved[0]!.resolved.arn)).toBe('allow');
    expect(exactArnWarnings(resolved, [{ owner: 'p', statements }])).toEqual([]);
    for (const resource of ['*', `arn:aws:secretsmanager:us-east-1:123456789012:secret:${secretName}-??????`, 'arn:aws:secretsmanager:us-east-1:123456789012:secret:${aws:username}-x']) {
      expect(exactArnWarnings(resolved, [{ owner: 'p', statements: policy(read(resource)) }]), resource).toEqual([]);
    }
  });

  it('an exact ARN equal to the synthesized one, or for another secret, raises no warning', () => {
    const raw = res('aws_secretsmanager_secret', { name: secretName }, { address: 'aws_secretsmanager_secret.partner' });
    const resolved = resolvedFor(raw);
    expect(exactArnWarnings(resolved, [{ owner: 'p', statements: policy(read(secretArn('AAAAAA'))) }])).toEqual([]);
    expect(exactArnWarnings(resolved, [{ owner: 'p', statements: policy(read('arn:aws:secretsmanager:us-east-1:123456789012:secret:other/secret-Zz9Yy8')) }])).toEqual([]);
    expect(exactArnWarnings(resolved, [{ owner: 'p', statements: policy(read('arn:aws:s3:::bucket')) }])).toEqual([]);
  });

  it('applies to Deny statements, ignores NotResource, and de-duplicates', () => {
    const raw = res('aws_secretsmanager_secret', { name: secretName }, { address: 'aws_secretsmanager_secret.partner' });
    const resolved = resolvedFor(raw);
    const deny = policy({ Sid: 'D', Effect: 'Deny', Action: '*', Resource: [secretArn('Zz9Yy8'), secretArn('Zz9Yy8')] });
    expect(exactArnWarnings(resolved, [{ owner: 'p', statements: deny }])).toHaveLength(1);
    const notResource = policy({ Effect: 'Allow', Action: '*', NotResource: secretArn('Zz9Yy8') });
    expect(exactArnWarnings(resolved, [{ owner: 'p', statements: notResource }])).toEqual([]);
  });

  it('covers agents and RDS database users with a generated id', () => {
    const agent = res('aws_bedrockagent_agent', {}, { address: 'aws_bedrockagent_agent.support' });
    const agentWarnings = exactArnWarnings(
      [{ address: agent.address, resolved: resolveArn(agent, ctx)! }],
      [{ owner: 'p', statements: policy({ Effect: 'Allow', Action: 'bedrock:InvokeAgent', Resource: 'arn:aws:bedrock:us-east-1:123456789012:agent/REALAGENT1' }) }],
    );
    expect(agentWarnings).toHaveLength(1);

    const db = res('aws_db_instance', { username: 'app' }, { address: 'aws_db_instance.db' });
    const dbWarnings = exactArnWarnings(
      [{ address: 'aws_db_instance.db (rds-db user)', resolved: dbUserArn(db, ctx) }],
      [{ owner: 'p', statements: policy({ Effect: 'Allow', Action: 'rds-db:connect', Resource: 'arn:aws:rds-db:us-east-1:123456789012:dbuser:db-REAL123/app' }) }],
    );
    expect(dbWarnings).toHaveLength(1);
  });

  it('is deterministic: the same input in any policy order gives the same warnings', () => {
    const raw = res('aws_secretsmanager_secret', { name: secretName }, { address: 'aws_secretsmanager_secret.partner' });
    const a = { owner: 'a', statements: policy(read(secretArn('Zz9Yy8'))) };
    const b = { owner: 'b', statements: policy(read(secretArn('Qq1Ww2'))) };
    expect(exactArnWarnings(resolvedFor(raw), [a, b])).toEqual(exactArnWarnings(resolvedFor(raw), [b, a]));
  });
});

describe('ARN rules against the committed possessed-lab plan', () => {
  const file = fileURLToPath(new URL('../../../../fixtures/haunted-houses/possessed-lab/plan.json', import.meta.url));
  const { resources } = loadPlanResources({ files: [{ name: 'plan.json', content: readFileSync(file, 'utf8') }] });
  const byAddress = (address: string): RawResource => resources.find((r) => r.address === address)!;
  const statementsOf = (address: string): PolicyStatement[] =>
    parsePolicyDocument(valueAt(byAddress(address), 'policy'), { file: 'plan.json', line: 0 }).statements;
  const policies = resources
    .filter((r) => r.awsType === 'aws_iam_role_policy')
    .map((r) => ({ owner: r.address, statements: statementsOf(r.address) }));
  const arnCtx = makeArnContext(policies.map((p) => p.statements));
  const arnOf = (address: string): string => resolveArn(byAddress(address), arnCtx)!.arn;

  it('detects the single account used by the policies', () => {
    expect(arnCtx).toEqual({ account: '123456789012', warnings: [] });
  });

  it('every new resource gets a synthesized ARN (the plan has none), as expected', () => {
    for (const address of ['aws_iam_role.deploy', 'aws_dynamodb_table.orders', 'aws_secretsmanager_secret.partner_keys', 'aws_s3_bucket.customer_data']) {
      expect(resolveArn(byAddress(address), arnCtx)?.source, address).toBe('synthesized');
    }
  });

  it('literal policy ARNs match the synthesized ARNs of the resources they name', () => {
    expect(allows(statementsOf('aws_iam_role_policy.ci_deploy'), 'sts:AssumeRole', arnOf('aws_iam_role.deploy'))).toBe('allow');
    expect(allows(statementsOf('aws_iam_role_policy.ci_deploy'), 'sts:AssumeRole', arnOf('aws_iam_role.ci_deploy'))).toBe('deny');
    expect(allows(statementsOf('aws_iam_role_policy.task'), 'dynamodb:GetItem', arnOf('aws_dynamodb_table.orders'))).toBe('allow');
    expect(allows(statementsOf('aws_iam_role_policy.task'), 'secretsmanager:GetSecretValue', arnOf('aws_secretsmanager_secret.partner_keys'))).toBe('allow');
    expect(allows(statementsOf('aws_iam_role_policy.deploy'), 'secretsmanager:GetSecretValue', arnOf('aws_secretsmanager_secret.partner_keys'))).toBe('allow');
    expect(allows(statementsOf('aws_iam_role_policy.deploy'), 's3:GetObject', `${arnOf('aws_s3_bucket.customer_data')}/*`)).toBe('allow');
    expect(allows(statementsOf('aws_iam_role_policy.deploy'), 's3:GetObject', `${arnOf('aws_s3_bucket.tf_state')}/*`)).toBe('deny');
    expect(allows(statementsOf('aws_iam_role_policy.agent_tools'), 's3:GetObject', `${arnOf('aws_s3_bucket.customer_data')}/*`)).toBe('allow');
    expect(allows(statementsOf('aws_iam_role_policy.ci_deploy'), 's3:GetObject', `${arnOf('aws_s3_bucket.tf_state')}/*`)).toBe('allow');
    expect(allows(statementsOf('aws_iam_role_policy.chat_gateway'), 'bedrock:InvokeAgent', arnOf('aws_bedrockagent_agent.support'))).toBe('allow');
  });

  it('raises no exact-ARN warnings for these policies (they use a "-*" pattern for the secret)', () => {
    const resolved = resources
      .map((r) => ({ address: r.address, resolved: resolveArn(r, arnCtx) }))
      .filter((x): x is ResolvedResourceArn => x.resolved !== undefined);
    expect(exactArnWarnings(resolved, policies)).toEqual([]);
  });
});