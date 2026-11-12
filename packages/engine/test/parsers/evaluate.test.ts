import { describe, expect, it } from 'vitest';
import { allows, parsePolicyDocument, type PolicyStatement } from '../../src/index';
import { globMatch, matchPattern } from '../../src/parsers/iam/match';

const SRC = { file: 'p.json', line: 0 };
const policy = (...statements: Array<Record<string, unknown>>): PolicyStatement[] =>
  parsePolicyDocument({ Version: '2012-10-17', Statement: statements }, SRC).statements;

const allow = (action: string | string[], resource: string | string[] = '*', extra: Record<string, unknown> = {}) => ({
  Effect: 'Allow',
  Action: action,
  Resource: resource,
  ...extra,
});
const deny = (action: string | string[], resource: string | string[] = '*', extra: Record<string, unknown> = {}) => ({
  Effect: 'Deny',
  Action: action,
  Resource: resource,
  ...extra,
});

describe('globMatch', () => {
  it.each([
    ['*', '', true],
    ['*', 'anything:at/all', true],
    ['', '', true],
    ['', 'a', false],
    ['a?c', 'abc', true],
    ['a?c', 'ac', false],
    ['a?c', 'abbc', false],
    ['s3:Get*', 's3:GetObject', true],
    ['s3:Get*', 's3:PutObject', false],
    ['*:*', 'iam:CreateUser', true],
    ['**', 'x', true],
    ['a*b*c', 'aXXbYYc', true],
    ['a*b*c', 'aXXcYYb', false],
    ['a.c', 'abc', false],
    ['a[bc]', 'ab', false],
    ['(x)', 'x', false],
    ['(x)', '(x)', true],
    ['a\\b', 'a\\b', true],
  ])('%j vs %j is %s', (pattern, text, expected) => {
    expect(globMatch(pattern, text, false)).toBe(expected);
  });

  it('folds case only when asked', () => {
    expect(globMatch('S3:getobject', 's3:GetObject', true)).toBe(true);
    expect(globMatch('S3:getobject', 's3:GetObject', false)).toBe(false);
  });
});

describe('matchPattern: policy variables', () => {
  it('is maybe when a variable could make the pattern match, no-match otherwise', () => {
    expect(matchPattern('arn:aws:s3:::${aws:username}/*', 'arn:aws:s3:::alice/key', false)).toBe('maybe');
    expect(matchPattern('arn:aws:s3:::${aws:username}/*', 'arn:aws:iam::1:role/x', false)).toBe('no-match');
    expect(matchPattern('${aws:username}', 'anything', false)).toBe('maybe');
  });
  it('treats an unterminated "${" as literal text', () => {
    expect(matchPattern('a${b', 'a${b', false)).toBe('match');
    expect(matchPattern('a${b', 'ab', false)).toBe('no-match');
  });
});

describe('allows', () => {
  it('allows an exact match and denies anything not allowed (implicit deny)', () => {
    const p = policy(allow('s3:GetObject', 'arn:aws:s3:::b/*'));
    expect(allows(p, 's3:GetObject', 'arn:aws:s3:::b/key')).toBe('allow');
    expect(allows(p, 's3:PutObject', 'arn:aws:s3:::b/key')).toBe('deny');
    expect(allows(p, 's3:GetObject', 'arn:aws:s3:::other/key')).toBe('deny');
    expect(allows([], 's3:GetObject', '*')).toBe('deny');
  });

  it('handles * and ? in actions and resources', () => {
    const p = policy(allow(['s3:Get?bject', 'iam:Create*'], 'arn:aws:s3:::b?/*'));
    expect(allows(p, 's3:GetObject', 'arn:aws:s3:::b1/k')).toBe('allow');
    expect(allows(p, 'iam:CreateUser', 'arn:aws:s3:::b1/k')).toBe('allow');
    expect(allows(p, 's3:GetObjects', 'arn:aws:s3:::b1/k')).toBe('deny');
    expect(allows(p, 's3:GetObject', 'arn:aws:s3:::b12/k')).toBe('deny');
  });

  it('matches actions case-insensitively and resources case-sensitively', () => {
    const p = policy(allow('S3:getobject', 'arn:aws:s3:::Bucket/*'));
    expect(allows(p, 's3:GetObject', 'arn:aws:s3:::Bucket/k')).toBe('allow');
    expect(allows(p, 's3:GetObject', 'arn:aws:s3:::bucket/k')).toBe('deny');
  });

  it('an explicit Deny wins over an Allow in any order', () => {
    const a = allow('*');
    const d = deny('s3:Delete*', 'arn:aws:s3:::prod/*');
    expect(allows(policy(a, d), 's3:DeleteObject', 'arn:aws:s3:::prod/k')).toBe('deny');
    expect(allows(policy(d, a), 's3:DeleteObject', 'arn:aws:s3:::prod/k')).toBe('deny');
    expect(allows(policy(a, d), 's3:DeleteObject', 'arn:aws:s3:::dev/k')).toBe('allow');
    expect(allows(policy(a, d), 's3:GetObject', 'arn:aws:s3:::prod/k')).toBe('allow');
  });

  it('Action "*" allows actions of services nobody has heard of', () => {
    const p = policy(allow('*'));
    expect(allows(p, 'madeup-service:DoAnything', '*')).toBe('allow');
    expect(allows(p, 'x', 'y')).toBe('allow');
  });

  describe('NotAction and NotResource', () => {
    it('Allow + NotAction allows everything except the listed patterns', () => {
      const p = policy({ Effect: 'Allow', NotAction: 'iam:*', Resource: '*' });
      expect(allows(p, 's3:GetObject', '*')).toBe('allow');
      expect(allows(p, 'iam:CreateUser', '*')).toBe('deny');
      expect(allows(p, 'IAM:createuser', '*')).toBe('deny');
    });
    it('Deny + NotAction denies everything except the listed patterns', () => {
      const p = policy(allow('*'), { Effect: 'Deny', NotAction: ['s3:*'], Resource: '*' });
      expect(allows(p, 's3:GetObject', '*')).toBe('allow');
      expect(allows(p, 'ec2:RunInstances', '*')).toBe('deny');
    });
    it('NotResource inverts the resource match', () => {
      const p = policy({ Effect: 'Allow', Action: 's3:*', NotResource: 'arn:aws:s3:::secret/*' });
      expect(allows(p, 's3:GetObject', 'arn:aws:s3:::open/k')).toBe('allow');
      expect(allows(p, 's3:GetObject', 'arn:aws:s3:::secret/k')).toBe('deny');
    });
  });

  describe('Resource handling', () => {
    it('a statement with no Resource does not apply (never "any resource")', () => {
      const p = policy({ Effect: 'Allow', Action: '*' });
      expect(allows(p, 'sts:AssumeRole', '*')).toBe('deny');
      expect(allows(p, 's3:GetObject', 'arn:aws:s3:::b/k')).toBe('deny');
    });
    it('a concrete ARN is not matched by a statement that lists other resources, and "*" is compared literally', () => {
      const p = policy(allow('s3:GetObject', 'arn:aws:s3:::b/*'));
      expect(allows(p, 's3:GetObject', '*')).toBe('deny');
      expect(allows(policy(allow('s3:GetObject', '*')), 's3:GetObject', '*')).toBe('allow');
    });
  });

  describe('conditions', () => {
    const cond = { Condition: { StringEquals: { 'aws:username': 'alice' } } };
    it('a conditional Allow is unknown, never allow', () => {
      expect(allows(policy(allow('s3:*', '*', cond)), 's3:GetObject', '*')).toBe('unknown');
    });
    it('a conditional Deny does not deny on its own; with an Allow it makes the answer unknown', () => {
      expect(allows(policy(deny('s3:*', '*', cond)), 's3:GetObject', '*')).toBe('deny');
      expect(allows(policy(allow('*'), deny('s3:*', '*', cond)), 's3:GetObject', '*')).toBe('unknown');
    });
    it('an unconditional Allow stays allow when a conditional Allow also matches', () => {
      expect(allows(policy(allow('s3:*', '*', cond), allow('s3:Get*')), 's3:GetObject', '*')).toBe('allow');
    });
    it('a conditional statement that does not match is ignored', () => {
      expect(allows(policy(allow('*'), deny('iam:*', '*', cond)), 's3:GetObject', '*')).toBe('allow');
    });
    it('every operator counts as an unevaluable condition, including IfExists and ForAnyValue', () => {
      for (const operator of ['StringEqualsIfExists', 'ForAnyValue:StringLike', 'Null', 'Bool', 'IpAddress']) {
        const c = { Condition: { [operator]: { 'aws:SourceIp': '10.0.0.0/8' } } };
        expect(allows(policy(allow('*', '*', c)), 'ec2:RunInstances', '*')).toBe('unknown');
      }
    });
  });

  describe('policy variables', () => {
    it('are never a definite match', () => {
      const p = policy(allow('s3:*', 'arn:aws:s3:::${aws:username}/*'));
      expect(allows(p, 's3:GetObject', 'arn:aws:s3:::alice/k')).toBe('unknown');
      expect(allows(p, 's3:GetObject', 'arn:aws:iam::1:role/r')).toBe('deny');
    });
    it('a Deny with a variable never produces a hard deny', () => {
      const p = policy(allow('*'), deny('s3:*', 'arn:aws:s3:::${aws:username}/*'));
      expect(allows(p, 's3:GetObject', 'arn:aws:s3:::alice/k')).toBe('unknown');
    });
  });

  describe('malformed input never throws', () => {
    it.each([
      ['statements not an array', 'x', 's3:Get', '*'],
      ['statements null', null, 's3:Get', '*'],
      ['action not a string', [], 5, '*'],
      ['resource not a string', [], 's3:Get', undefined],
      ['statement not an object', [1], 's3:Get', '*'],
      ['statement without effect', [{ actions: ['*'], resources: ['*'], conditions: [] }], 's3:Get', '*'],
      ['statement with non-string actions', [{ effect: 'Allow', actions: [1], resources: ['*'], conditions: [] }], 's3:Get', '*'],
    ])('%s gives unknown', (_name, statements, action, resource) => {
      expect(allows(statements as never, action as never, resource as never)).toBe('unknown');
    });
  });
});

describe('escalation action names (security-rules.md) against their natural patterns', () => {
  const ACTIONS = [
    'iam:PassRole',
    'iam:CreatePolicyVersion',
    'iam:SetDefaultPolicyVersion',
    'iam:AttachUserPolicy',
    'iam:AttachRolePolicy',
    'iam:PutUserPolicy',
    'iam:PutRolePolicy',
    'iam:CreateAccessKey',
    'iam:UpdateAssumeRolePolicy',
    'lambda:CreateFunction',
    'lambda:UpdateFunctionConfiguration',
    'lambda:InvokeFunction',
    'ec2:RunInstances',
    'sts:AssumeRole',
  ];

  it.each(ACTIONS)('%s is matched by its own name, its service wildcard, "*" and a lower-case spelling', (action) => {
    const service = action.split(':')[0]!;
    for (const pattern of [action, `${service}:*`, '*', action.toLowerCase(), action.toUpperCase()]) {
      expect(allows(policy(allow(pattern)), action, '*'), pattern).toBe('allow');
    }
  });

  it('prefix patterns cover exactly the intended actions', () => {
    const attach = policy(allow('iam:Attach*'));
    expect(allows(attach, 'iam:AttachUserPolicy', '*')).toBe('allow');
    expect(allows(attach, 'iam:AttachRolePolicy', '*')).toBe('allow');
    expect(allows(attach, 'iam:PutRolePolicy', '*')).toBe('deny');
    const put = policy(allow('iam:Put*Policy'));
    expect(allows(put, 'iam:PutUserPolicy', '*')).toBe('allow');
    expect(allows(put, 'iam:PutRolePolicy', '*')).toBe('allow');
    expect(allows(put, 'iam:AttachRolePolicy', '*')).toBe('deny');
    const version = policy(allow('iam:*PolicyVersion'));
    expect(allows(version, 'iam:CreatePolicyVersion', '*')).toBe('allow');
    expect(allows(version, 'iam:SetDefaultPolicyVersion', '*')).toBe('allow');
    expect(allows(policy(allow('iam:PassRol?')), 'iam:PassRole', '*')).toBe('allow');
    expect(allows(policy(allow('lambda:Update*')), 'lambda:UpdateFunctionConfiguration', '*')).toBe('allow');
    expect(allows(policy(allow('lambda:Update*')), 'lambda:InvokeFunction', '*')).toBe('deny');
  });

  it('a Deny on iam:* removes every IAM escalation action but not the others', () => {
    const p = policy(allow('*'), deny('iam:*'));
    for (const action of ACTIONS) {
      expect(allows(p, action, '*')).toBe(action.startsWith('iam:') ? 'deny' : 'allow');
    }
  });
});
