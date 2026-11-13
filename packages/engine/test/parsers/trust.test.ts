import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parsePolicyDocument, type PolicyStatement } from '../../src/index';
import { mapResources } from '../../src/parsers/aws/mapper';
import { publicAssume, trustAdmits, trustedServicePrincipals } from '../../src/parsers/iam/trust';
import { loadPlanResources } from '../../src/parsers/terraform-plan';

const SRC = { file: 'trust.json', line: 3 };
const trust = (...statements: Array<Record<string, unknown>>): PolicyStatement[] =>
  parsePolicyDocument({ Version: '2012-10-17', Statement: statements }, SRC).statements;
const allow = (principal: unknown, extra: Record<string, unknown> = {}, action: string | string[] = 'sts:AssumeRole') => ({
  Effect: 'Allow',
  Principal: principal,
  Action: action,
  ...extra,
});
const deny = (principal: unknown, extra: Record<string, unknown> = {}, action: string | string[] = 'sts:AssumeRole') => ({
  Effect: 'Deny',
  Principal: principal,
  Action: action,
  ...extra,
});

const ROLE_A = 'arn:aws:iam::111122223333:role/a';
const ROLE_B = 'arn:aws:iam::111122223333:role/b';
const OTHER_ACCOUNT_ROLE = 'arn:aws:iam::999988887777:role/a';
const GITHUB = 'arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com';
const SUB = 'token.actions.githubusercontent.com:sub';
const AUD = 'token.actions.githubusercontent.com:aud';
const web = (conditions?: Record<string, unknown>, extra: Record<string, unknown> = {}, action = 'sts:AssumeRoleWithWebIdentity') =>
  allow({ Federated: GITHUB }, { ...(conditions ? { Condition: conditions } : {}), ...extra }, action);

describe('trustAdmits: AWS principals', () => {
  it('admits the exact ARN and nobody else', () => {
    const t = trust(allow({ AWS: ROLE_A }));
    expect(trustAdmits(t, { kind: 'AWS', value: ROLE_A })).toBe('allow');
    expect(trustAdmits(t, { kind: 'AWS', value: ROLE_B })).toBe('deny');
    expect(trustAdmits(t, { kind: 'AWS', value: OTHER_ACCOUNT_ROLE })).toBe('deny');
  });

  it('admits every principal of the account when the account root (or the bare account id) is trusted', () => {
    for (const trusted of ['arn:aws:iam::111122223333:root', '111122223333']) {
      const t = trust(allow({ AWS: trusted }));
      expect(trustAdmits(t, { kind: 'AWS', value: ROLE_A }), trusted).toBe('allow');
      expect(trustAdmits(t, { kind: 'AWS', value: ROLE_B }), trusted).toBe('allow');
      expect(trustAdmits(t, { kind: 'AWS', value: 'arn:aws:iam::111122223333:user/u' }), trusted).toBe('allow');
      expect(trustAdmits(t, { kind: 'AWS', value: OTHER_ACCOUNT_ROLE }), trusted).toBe('deny');
    }
  });

  it('treats the account root of another account as no match', () => {
    expect(trustAdmits(trust(allow({ AWS: 'arn:aws:iam::999988887777:root' })), { kind: 'AWS', value: ROLE_A })).toBe('deny');
  });

  it('admits every AWS principal for Principal "*" and {"AWS": "*"}', () => {
    for (const principal of ['*', { AWS: '*' }, { AWS: ['x', '*'] }]) {
      const t = trust(allow(principal));
      expect(trustAdmits(t, { kind: 'AWS', value: ROLE_A })).toBe('allow');
      expect(trustAdmits(t, { kind: 'AWS', value: OTHER_ACCOUNT_ROLE })).toBe('allow');
    }
  });

  it('never lets "*" stand for a service or an identity provider', () => {
    const t = trust(allow('*'));
    expect(trustAdmits(t, { kind: 'Service', value: 'lambda.amazonaws.com' })).toBe('deny');
    expect(trustAdmits(t, { kind: 'Federated', value: GITHUB })).toBe('deny');
  });

  it('does not match a different principal kind with the same text', () => {
    const t = trust(allow({ Service: 'lambda.amazonaws.com' }));
    expect(trustAdmits(t, { kind: 'AWS', value: 'lambda.amazonaws.com' })).toBe('deny');
  });
});

describe('trustAdmits: services and federation', () => {
  it('matches a Service principal exactly', () => {
    const t = trust(allow({ Service: ['ec2.amazonaws.com', 'lambda.amazonaws.com'] }));
    expect(trustAdmits(t, { kind: 'Service', value: 'lambda.amazonaws.com' })).toBe('allow');
    expect(trustAdmits(t, { kind: 'Service', value: 'ecs-tasks.amazonaws.com' })).toBe('deny');
  });

  it('matches a Federated principal for AssumeRoleWithWebIdentity (the default action for that kind)', () => {
    const t = trust(web());
    expect(trustAdmits(t, { kind: 'Federated', value: GITHUB })).toBe('allow');
    expect(trustAdmits(t, { kind: 'Federated', value: 'arn:aws:iam::1:oidc-provider/other' })).toBe('deny');
    expect(trustAdmits(t, { kind: 'Federated', value: GITHUB }, 'sts:AssumeRole')).toBe('deny');
  });

  it('applies the action given explicitly', () => {
    const t = trust(allow({ AWS: ROLE_A }, {}, 'sts:TagSession'));
    expect(trustAdmits(t, { kind: 'AWS', value: ROLE_A })).toBe('deny');
    expect(trustAdmits(t, { kind: 'AWS', value: ROLE_A }, 'sts:TagSession')).toBe('allow');
  });
});

describe('trustAdmits: actions', () => {
  it.each([
    ['sts:AssumeRole', 'allow'],
    ['STS:ASSUMEROLE', 'allow'],
    ['sts:Assume*', 'allow'],
    ['sts:*', 'allow'],
    ['*', 'allow'],
    ['sts:AssumeRoleWithSAML', 'deny'],
    ['sts:GetCallerIdentity', 'deny'],
    ['s3:*', 'deny'],
  ])('Action %s -> %s for sts:AssumeRole', (action, expected) => {
    expect(trustAdmits(trust(allow({ AWS: ROLE_A }, {}, action)), { kind: 'AWS', value: ROLE_A })).toBe(expected);
  });

  it('honours NotAction', () => {
    const t = trust({ Effect: 'Allow', Principal: { AWS: ROLE_A }, NotAction: 'sts:AssumeRoleWithSAML' });
    expect(trustAdmits(t, { kind: 'AWS', value: ROLE_A })).toBe('allow');
    const none = trust({ Effect: 'Allow', Principal: { AWS: ROLE_A }, NotAction: 'sts:*' });
    expect(trustAdmits(none, { kind: 'AWS', value: ROLE_A })).toBe('deny');
  });

  it('ignores identity-policy statements (no Principal)', () => {
    const t = trust({ Effect: 'Allow', Action: '*', Resource: '*' });
    expect(trustAdmits(t, { kind: 'AWS', value: ROLE_A })).toBe('deny');
  });
});

describe('trustAdmits: conditions, Deny and NotPrincipal', () => {
  const cond = { Condition: { StringEquals: { 'sts:ExternalId': 'abc' } } };

  it('a conditional Allow is unknown, never allow', () => {
    expect(trustAdmits(trust(allow({ AWS: ROLE_A }, cond)), { kind: 'AWS', value: ROLE_A })).toBe('unknown');
  });

  it('an unconditional Allow stays allow when a conditional one also matches', () => {
    const t = trust(allow({ AWS: ROLE_A }, cond), allow({ AWS: ROLE_A }));
    expect(trustAdmits(t, { kind: 'AWS', value: ROLE_A })).toBe('allow');
  });

  it('an explicit Deny wins in any order', () => {
    const a = allow({ AWS: ROLE_A });
    const d = deny({ AWS: ROLE_A });
    expect(trustAdmits(trust(a, d), { kind: 'AWS', value: ROLE_A })).toBe('deny');
    expect(trustAdmits(trust(d, a), { kind: 'AWS', value: ROLE_A })).toBe('deny');
    expect(trustAdmits(trust(a, d), { kind: 'AWS', value: ROLE_B })).toBe('deny');
  });

  it('a conditional Deny makes an otherwise allowed principal unknown, and alone denies', () => {
    const a = allow({ AWS: '*' });
    const d = deny({ AWS: ROLE_A }, cond);
    expect(trustAdmits(trust(a, d), { kind: 'AWS', value: ROLE_A })).toBe('unknown');
    expect(trustAdmits(trust(a, d), { kind: 'AWS', value: ROLE_B })).toBe('allow');
    expect(trustAdmits(trust(d), { kind: 'AWS', value: ROLE_A })).toBe('deny');
  });

  it('NotPrincipal admits everyone except the listed principals', () => {
    const t = trust({ Effect: 'Allow', NotPrincipal: { AWS: ROLE_A }, Action: 'sts:AssumeRole' });
    expect(trustAdmits(t, { kind: 'AWS', value: ROLE_A })).toBe('deny');
    expect(trustAdmits(t, { kind: 'AWS', value: ROLE_B })).toBe('allow');
    expect(trustAdmits(t, { kind: 'Service', value: 'lambda.amazonaws.com' })).toBe('allow');
  });

  it('gives unknown for malformed input and never throws', () => {
    const p = { kind: 'AWS', value: ROLE_A } as const;
    for (const bad of [null, undefined, 'x', 3, [null], [{}], [{ effect: 'Allow' }], [{ effect: 'Allow', actions: [1], conditions: [] }]]) {
      expect(trustAdmits(bad as never, p)).toBe('unknown');
    }
    expect(trustAdmits([], null as never)).toBe('unknown');
    expect(trustAdmits([], { kind: 'AWS' } as never)).toBe('unknown');
    expect(trustAdmits([], p, 5 as never)).toBe('unknown');
    expect(trustAdmits([], p)).toBe('deny');
  });
});

describe('trustedServicePrincipals', () => {
  it('lists service principals of Allow statements for AssumeRole, sorted and de-duplicated', () => {
    const t = trust(
      allow({ Service: ['lambda.amazonaws.com', 'ec2.amazonaws.com'] }),
      allow({ Service: 'ec2.amazonaws.com' }),
      allow({ AWS: ROLE_A }),
    );
    expect(trustedServicePrincipals(t)).toEqual([
      { service: 'ec2.amazonaws.com', confidence: 'certain' },
      { service: 'lambda.amazonaws.com', confidence: 'certain' },
    ]);
  });

  it('marks a conditional statement as conditional unless an unconditional one also names the service', () => {
    const cond = { Condition: { StringEquals: { 'aws:SourceAccount': '1' } } };
    expect(trustedServicePrincipals(trust(allow({ Service: 'a.amazonaws.com' }, cond)))).toEqual([{ service: 'a.amazonaws.com', confidence: 'conditional' }]);
    expect(trustedServicePrincipals(trust(allow({ Service: 'a.amazonaws.com' }, cond), allow({ Service: 'a.amazonaws.com' })))).toEqual([
      { service: 'a.amazonaws.com', confidence: 'certain' },
    ]);
    expect(trustedServicePrincipals(trust(allow({ Service: 'a.amazonaws.com' }), allow({ Service: 'a.amazonaws.com' }, cond)))).toEqual([
      { service: 'a.amazonaws.com', confidence: 'certain' },
    ]);
  });

  it('ignores Deny statements, other actions and NotPrincipal', () => {
    expect(trustedServicePrincipals(trust(deny({ Service: 'a.amazonaws.com' })))).toEqual([]);
    expect(trustedServicePrincipals(trust(allow({ Service: 'a.amazonaws.com' }, {}, 'sts:TagSession')))).toEqual([]);
    expect(trustedServicePrincipals(trust({ Effect: 'Allow', NotPrincipal: { Service: 'a.amazonaws.com' }, Action: 'sts:AssumeRole' }))).toEqual([]);
    expect(trustedServicePrincipals(null as never)).toEqual([]);
  });
});

describe('publicAssume: any AWS principal', () => {
  it('Principal "*" without a Condition is certainly exposed, with the statement as evidence', () => {
    for (const principal of ['*', { AWS: '*' }]) {
      const r = publicAssume(trust(allow(principal)));
      expect(r).toMatchObject({ exposed: true, confidence: 'certain', source: SRC });
      expect(r.evidence).toContain('Allow sts:AssumeRole');
      expect(r.evidence).toContain('no Condition');
    }
  });

  it('Principal "*" with a Condition is exposed but conditional', () => {
    const r = publicAssume(trust(allow('*', { Condition: { StringEquals: { 'aws:PrincipalOrgID': 'o-abc' } } })));
    expect(r).toMatchObject({ exposed: true, confidence: 'conditional' });
    expect(r.evidence).toContain('aws:PrincipalOrgID=o-abc');
  });

  it('an unconditional Deny for "*" removes the exposure', () => {
    expect(publicAssume(trust(allow('*'), deny('*'))).exposed).toBe(false);
    expect(publicAssume(trust(allow('*'), deny('*', { Condition: { Bool: { 'aws:SecureTransport': 'false' } } }))).exposed).toBe(true);
  });

  it('Allow + NotPrincipal is exposed (everyone except the listed principal)', () => {
    const r = publicAssume(trust({ Effect: 'Allow', NotPrincipal: { AWS: ROLE_A }, Action: 'sts:AssumeRole' }));
    expect(r).toMatchObject({ exposed: true, confidence: 'certain' });
  });

  it('a Deny that excludes the outsider removes the exposure (found by a property test)', () => {
    const everyoneButGithub = { Effect: 'Deny', NotPrincipal: { Federated: GITHUB }, Action: 'sts:AssumeRole' };
    expect(publicAssume(trust(allow('*'), everyoneButGithub)).exposed).toBe(false);
    const everyoneButOne = { Effect: 'Deny', NotPrincipal: { AWS: ROLE_A }, Action: 'sts:AssumeRole' };
    expect(publicAssume(trust(allow('*'), everyoneButOne)).exposed).toBe(false);
    expect(trustAdmits(trust(allow('*'), everyoneButOne), { kind: 'AWS', value: ROLE_A })).toBe('allow');
    // A conditional version only makes the exposure conditional.
    const soft = { ...everyoneButOne, Condition: { Bool: { 'aws:SecureTransport': 'false' } } };
    expect(publicAssume(trust(allow('*'), soft))).toMatchObject({ exposed: true, confidence: 'conditional' });
  });

  it('an unconditional Deny for the OIDC provider removes the OIDC exposure; a conditional one makes it conditional', () => {
    const base = web({ StringLike: { [SUB]: 'repo:*' } });
    expect(publicAssume(trust(base)).confidence).toBe('certain');
    expect(publicAssume(trust(base, deny({ Federated: GITHUB }, {}, 'sts:AssumeRoleWithWebIdentity'))).exposed).toBe(false);
    const soft = deny({ Federated: GITHUB }, { Condition: { StringEquals: { [AUD]: 'other' } } }, 'sts:AssumeRoleWithWebIdentity');
    expect(publicAssume(trust(base, soft))).toMatchObject({ exposed: true, confidence: 'conditional' });
  });

  it('Allow + NotPrincipal "*" excludes everyone, so it is not exposed (found by a property test)', () => {
    for (const notPrincipal of ['*', { AWS: '*' }]) {
      const t = trust({ Effect: 'Allow', NotPrincipal: notPrincipal, Action: 'sts:AssumeRole' });
      expect(publicAssume(t).exposed).toBe(false);
      expect(trustAdmits(t, { kind: 'AWS', value: ROLE_A })).toBe('deny');
    }
  });

  it.each([
    ['a specific role', allow({ AWS: ROLE_A })],
    ['an account root', allow({ AWS: 'arn:aws:iam::111122223333:root' })],
    ['a service', allow({ Service: 'lambda.amazonaws.com' })],
    ['another action', allow('*', {}, 'sts:TagSession')],
    ['a Deny only', deny('*')],
  ])('%s is not exposed', (_name, statement) => {
    expect(publicAssume(trust(statement))).toEqual({ exposed: false, confidence: 'certain', evidence: '' });
  });

  it('is not exposed for an empty or malformed trust policy', () => {
    for (const bad of [[], null, undefined, 'x', [null], [{}]]) {
      expect(publicAssume(bad as never).exposed).toBe(false);
    }
  });
});

describe('publicAssume: OIDC federation', () => {
  it('the wildcard repo sub of the possessed-lab CI role is certainly exposed', () => {
    const r = publicAssume(trust(web({ StringEquals: { [AUD]: 'sts.amazonaws.com' }, StringLike: { [SUB]: 'repo:*' } })));
    expect(r).toMatchObject({ exposed: true, confidence: 'certain', source: SRC });
    expect(r.evidence).toContain(`StringLike ${SUB}=repo:*`);
    expect(r.evidence).toContain('Federated=');
  });

  it.each([
    ['repo:*', true],
    ['*', true],
    ['*:ref:refs/heads/main', true],
    ['repo:*/app', true],
    ['repo:myorg/*', false],
    ['repo:myorg/app:ref:refs/heads/*', false],
    ['repo:myorg/app:ref:refs/heads/main', false],
    ['repo:myorg*', false],
  ])('StringLike sub %s is exposed: %s', (value, exposed) => {
    expect(publicAssume(trust(web({ StringLike: { [SUB]: value } }))).exposed).toBe(exposed);
  });

  it('StringEquals has no wildcards, so "repo:*" there is a literal and restricts', () => {
    expect(publicAssume(trust(web({ StringEquals: { [SUB]: 'repo:*' } }))).exposed).toBe(false);
    expect(publicAssume(trust(web({ StringEqualsIgnoreCase: { [SUB]: 'repo:*' } }))).exposed).toBe(false);
  });

  it('an IfExists operator behaves like its base operator', () => {
    expect(publicAssume(trust(web({ StringLikeIfExists: { [SUB]: 'repo:*' } }))).exposed).toBe(true);
    expect(publicAssume(trust(web({ StringEqualsIfExists: { [SUB]: 'repo:*' } }))).exposed).toBe(false);
  });

  it('a list of sub values is exposed when any value is a wildcard owner', () => {
    expect(publicAssume(trust(web({ StringLike: { [SUB]: ['repo:myorg/*', 'repo:*'] } }))).exposed).toBe(true);
    expect(publicAssume(trust(web({ StringLike: { [SUB]: ['repo:myorg/*', 'repo:other/*'] } }))).exposed).toBe(false);
  });

  it('every sub condition must be permissive: one restrictive condition closes the exposure', () => {
    const r = publicAssume(trust(web({ StringLike: { [SUB]: 'repo:*' }, StringEquals: { [SUB]: 'repo:myorg/app:ref:refs/heads/main' } })));
    expect(r.exposed).toBe(false);
  });

  it('no sub condition is exposed: certainly with only an aud condition, conditionally with other keys', () => {
    expect(publicAssume(trust(web())).confidence).toBe('certain');
    expect(publicAssume(trust(web())).exposed).toBe(true);
    expect(publicAssume(trust(web({ StringEquals: { [AUD]: 'sts.amazonaws.com' } })))).toMatchObject({ exposed: true, confidence: 'certain' });
    const owner = publicAssume(trust(web({ StringEquals: { 'token.actions.githubusercontent.com:repository_owner': 'myorg' } })));
    expect(owner).toMatchObject({ exposed: true, confidence: 'conditional' });
  });

  it('a wildcard sub plus another condition key is conditional', () => {
    const r = publicAssume(trust(web({ StringLike: { [SUB]: 'repo:*' }, Bool: { 'aws:SecureTransport': 'true' } })));
    expect(r).toMatchObject({ exposed: true, confidence: 'conditional' });
  });

  it('operators the engine cannot evaluate make the exposure conditional, not certain and not hidden', () => {
    for (const operator of ['StringNotEquals', 'ForAnyValue:StringLike', 'ForAllValues:StringLike', 'Null']) {
      expect(publicAssume(trust(web({ [operator]: { [SUB]: 'repo:myorg/app' } }))), operator).toMatchObject({ exposed: true, confidence: 'conditional' });
    }
  });

  it('only OIDC providers count: SAML and other federated principals are not public', () => {
    const saml = allow({ Federated: 'arn:aws:iam::123456789012:saml-provider/idp' }, {}, 'sts:AssumeRoleWithSAML');
    expect(publicAssume(trust(saml)).exposed).toBe(false);
    const samlWithWebAction = allow({ Federated: 'arn:aws:iam::123456789012:saml-provider/idp' }, {}, 'sts:AssumeRoleWithWebIdentity');
    expect(publicAssume(trust(samlWithWebAction)).exposed).toBe(false);
    expect(publicAssume(trust(allow({ Federated: 'cognito-identity.amazonaws.com' }, {}, 'sts:AssumeRoleWithWebIdentity'))).exposed).toBe(false);
  });

  it('needs an action that covers AssumeRoleWithWebIdentity', () => {
    expect(publicAssume(trust(web(undefined, {}, 'sts:AssumeRole'))).exposed).toBe(false);
    expect(publicAssume(trust(web(undefined, {}, 'sts:*'))).exposed).toBe(true);
    expect(publicAssume(trust(web(undefined, {}, '*'))).exposed).toBe(true);
    expect(publicAssume(trust(web(undefined, {}, 'sts:TagSession'))).exposed).toBe(false);
  });

  it('prefers the certain exposure over a conditional one, deterministically', () => {
    const conditional = web({ StringLike: { [SUB]: 'repo:*' }, Bool: { 'aws:SecureTransport': 'true' } });
    const certain = allow('*');
    const a = publicAssume(trust(conditional, certain));
    const b = publicAssume(trust(certain, conditional));
    expect(a).toEqual(b);
    expect(a.confidence).toBe('certain');
  });
});

describe('committed haunted-house plans', () => {
  const dir = (house: string): string => fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/plan.json`, import.meta.url));
  const roles = (house: string) =>
    mapResources(loadPlanResources({ files: [{ name: 'plan.json', content: readFileSync(dir(house), 'utf8') }] }).resources).nodes.filter(
      (n) => n.raw.awsType === 'aws_iam_role',
    );

  it('exactly one role in the three houses is publicly assumable: the possessed-lab CI role, with certain confidence', () => {
    const exposed = ['manor', 'asylum', 'possessed-lab'].flatMap((house) =>
      roles(house)
        .map((r) => ({ house, address: r.raw.address, result: publicAssume(r.trust) }))
        .filter((x) => x.result.exposed),
    );
    expect(exposed.map((e) => `${e.house}/${e.address}`)).toEqual(['possessed-lab/aws_iam_role.ci_deploy']);
    expect(exposed[0]!.result.confidence).toBe('certain');
    expect(exposed[0]!.result.evidence).toContain('repo:*');
  });

  it('service trust: manor web is EC2, asylum fn and admin are Lambda, the lab task role is ECS tasks', () => {
    const services = (house: string, address: string) => trustedServicePrincipals(roles(house).find((r) => r.raw.address === address)!.trust).map((s) => s.service);
    expect(services('manor', 'aws_iam_role.web')).toEqual(['ec2.amazonaws.com']);
    expect(services('asylum', 'aws_iam_role.fn')).toEqual(['lambda.amazonaws.com']);
    expect(services('asylum', 'aws_iam_role.admin')).toEqual(['lambda.amazonaws.com']);
    expect(services('possessed-lab', 'aws_iam_role.task')).toEqual(['ecs-tasks.amazonaws.com']);
    expect(services('possessed-lab', 'aws_iam_role.ci_deploy')).toEqual([]);
  });

  it('possessed-lab: the deploy role trusts the CI role and nobody else', () => {
    const deploy = roles('possessed-lab').find((r) => r.raw.address === 'aws_iam_role.deploy')!;
    expect(trustAdmits(deploy.trust, { kind: 'AWS', value: 'arn:aws:iam::123456789012:role/lab-ci-deploy-role' })).toBe('allow');
    expect(trustAdmits(deploy.trust, { kind: 'AWS', value: 'arn:aws:iam::123456789012:role/lab-task-role' })).toBe('deny');
    expect(trustAdmits(deploy.trust, { kind: 'Service', value: 'lambda.amazonaws.com' })).toBe('deny');
  });

  it('asylum: the lambda service may assume the admin role, no AWS principal may', () => {
    const admin = roles('asylum').find((r) => r.raw.address === 'aws_iam_role.admin')!;
    expect(trustAdmits(admin.trust, { kind: 'Service', value: 'lambda.amazonaws.com' })).toBe('allow');
    expect(trustAdmits(admin.trust, { kind: 'AWS', value: 'arn:aws:iam::123456789012:role/asylum-fn-role' })).toBe('deny');
  });

  it('possessed-lab: the CI role admits the GitHub OIDC provider (conditions make a plain trust check unknown)', () => {
    const ci = roles('possessed-lab').find((r) => r.raw.address === 'aws_iam_role.ci_deploy')!;
    expect(trustAdmits(ci.trust, { kind: 'Federated', value: GITHUB })).toBe('unknown');
    expect(trustAdmits(ci.trust, { kind: 'AWS', value: ROLE_A })).toBe('deny');
  });
});
