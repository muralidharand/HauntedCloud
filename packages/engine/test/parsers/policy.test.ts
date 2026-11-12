import { describe, expect, it } from 'vitest';
import { parsePolicyDocument, serializePolicy } from '../../src/index';

const SRC = { file: 'p.json', line: 0 };
const parse = (doc: unknown) => parsePolicyDocument(doc, SRC);
const errors = (doc: unknown) => parse(doc).errors.filter((e) => (e.severity ?? 'error') === 'error');

describe('parsePolicyDocument: shapes', () => {
  it('accepts Statement as an object and Action/Resource as strings', () => {
    const { statements, errors: errs } = parse({
      Version: '2012-10-17',
      Statement: { Effect: 'Allow', Action: 's3:*', Resource: '*' },
    });
    expect(errs).toEqual([]);
    expect(statements).toEqual([
      {
        effect: 'Allow',
        actions: ['s3:*'],
        notAction: false,
        resources: ['*'],
        notResource: false,
        notPrincipal: false,
        conditions: [],
        source: SRC,
      },
    ]);
  });

  it('keeps wildcard patterns as written; nothing is expanded', () => {
    const { statements } = parse({ Statement: [{ Effect: 'Allow', Action: ['iam:Attach*', '*', 'S3:Get?bject'], Resource: 'arn:aws:s3:::b*' }] });
    expect(statements[0]!.actions).toEqual(['*', 'S3:Get?bject', 'iam:Attach*']);
    expect(statements[0]!.resources).toEqual(['arn:aws:s3:::b*']);
  });

  it('sorts and de-duplicates lists and conditions', () => {
    const { statements } = parse({
      Statement: [
        {
          Effect: 'Allow',
          Action: ['b:b', 'a:a', 'b:b'],
          Resource: ['z', 'y', 'z'],
          Condition: { StringLike: { 'z:key': ['2', '1', '2'], 'a:key': 'x' }, Bool: { 'aws:SecureTransport': true }, NumericEquals: { 'n:k': 5 } },
        },
      ],
    });
    const s = statements[0]!;
    expect(s.actions).toEqual(['a:a', 'b:b']);
    expect(s.resources).toEqual(['y', 'z']);
    expect(s.conditions).toEqual([
      { operator: 'Bool', key: 'aws:SecureTransport', values: ['true'] },
      { operator: 'NumericEquals', key: 'n:k', values: ['5'] },
      { operator: 'StringLike', key: 'a:key', values: ['x'] },
      { operator: 'StringLike', key: 'z:key', values: ['1', '2'] },
    ]);
  });

  it('keeps NotAction and NotResource with their flags, and Deny statements', () => {
    const { statements } = parse({
      Statement: [
        { Effect: 'Deny', NotAction: ['iam:*'], NotResource: 'arn:aws:s3:::keep' },
        { Sid: 'Allow1', Effect: 'Allow', Action: 'ec2:Describe*', Resource: '*' },
      ],
    });
    expect(statements[0]).toMatchObject({ effect: 'Deny', notAction: true, actions: ['iam:*'], notResource: true, resources: ['arn:aws:s3:::keep'] });
    expect(statements[1]).toMatchObject({ sid: 'Allow1', effect: 'Allow', notAction: false, notResource: false });
  });

  it('stores a missing Resource as an empty list (not applicable), never as "any"', () => {
    const { statements } = parse({
      Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }],
    });
    expect(statements[0]!.resources).toEqual([]);
    expect(statements[0]!.notResource).toBe(false);
  });

  it('parses principals and NotPrincipal', () => {
    const { statements } = parse({
      Statement: [
        { Effect: 'Allow', Principal: '*', Action: 'sts:AssumeRole' },
        { Effect: 'Allow', Principal: { Service: ['b.amazonaws.com', 'a.amazonaws.com'], AWS: 'arn:aws:iam::1:root' }, Action: 'sts:AssumeRole' },
        { Effect: 'Deny', NotPrincipal: { AWS: 'arn:aws:iam::1:root' }, Action: '*', Resource: '*' },
      ],
    });
    expect(statements[0]!.principals).toEqual([{ type: '*', values: ['*'] }]);
    expect(statements[1]!.principals).toEqual([
      { type: 'AWS', values: ['arn:aws:iam::1:root'] },
      { type: 'Service', values: ['a.amazonaws.com', 'b.amazonaws.com'] },
    ]);
    expect(statements[2]).toMatchObject({ notPrincipal: true, principals: [{ type: 'AWS', values: ['arn:aws:iam::1:root'] }] });
  });

  it('reads JSON strings and URL-encoded JSON strings (get-account-authorization-details)', () => {
    const doc = { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 's3:GetObject', Resource: 'arn:aws:s3:::b/*' }] };
    const expected = parse(doc).statements;
    expect(parse(JSON.stringify(doc)).statements).toEqual(expected);
    expect(parse('  ' + encodeURIComponent(JSON.stringify(doc))).statements).toEqual(expected);
  });

  it('records the source on every statement', () => {
    const r = parsePolicyDocument({ Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] }, { file: 'x.tf', line: 7 });
    expect(r.statements[0]!.source).toEqual({ file: 'x.tf', line: 7 });
  });
});

describe('parsePolicyDocument: diagnostics', () => {
  it.each([
    ['Effect missing', { Action: '*', Resource: '*' }],
    ['Effect unknown', { Effect: 'Maybe', Action: '*', Resource: '*' }],
    ['Effect lowercase', { Effect: 'allow', Action: '*', Resource: '*' }],
    ['neither Action nor NotAction', { Effect: 'Allow', Resource: '*' }],
    ['both Action and NotAction', { Effect: 'Allow', Action: '*', NotAction: 'iam:*', Resource: '*' }],
    ['both Resource and NotResource', { Effect: 'Allow', Action: '*', Resource: '*', NotResource: 'x' }],
    ['empty Action list', { Effect: 'Allow', Action: [], Resource: '*' }],
    ['non-string Action', { Effect: 'Allow', Action: [1], Resource: '*' }],
    ['non-string Sid', { Sid: 4, Effect: 'Allow', Action: '*', Resource: '*' }],
    ['unsupported principal type', { Effect: 'Allow', Principal: { CanonicalUser: 'x' }, Action: '*' }],
    ['Condition not an object', { Effect: 'Allow', Action: '*', Resource: '*', Condition: 'x' }],
    ['not an object', 'Allow'],
  ])('drops only a statement with %s and reports it', (_name, bad) => {
    const good = { Effect: 'Deny', Action: 's3:*', Resource: '*' };
    const r = parse({ Statement: [bad, good] });
    expect(r.statements).toHaveLength(1);
    expect(r.statements[0]!.effect).toBe('Deny');
    expect(r.errors.filter((e) => e.severity === 'error')).toHaveLength(1);
    expect(r.errors[0]!.message).toMatch(/statement #0 dropped/);
  });

  it('names a dropped statement by Sid', () => {
    const r = parse({ Statement: [{ Sid: 'Oops', Effect: 'Nope', Action: '*', Resource: '*' }] });
    expect(r.errors[0]!.message).toMatch(/"Oops"/);
  });

  it('returns errors for unusable documents', () => {
    expect(errors('')).toHaveLength(1);
    expect(errors('not json')).toHaveLength(1);
    expect(errors('{')).toHaveLength(1);
    expect(errors('%7Bbroken%')).toHaveLength(1);
    expect(errors([])).toHaveLength(1);
    expect(errors(42)).toHaveLength(1);
    expect(errors(null)).toHaveLength(1);
    expect(errors({ Version: '2012-10-17' })).toHaveLength(1);
    expect(errors({ Statement: 'x' })).toHaveLength(1);
    expect(parse('').statements).toEqual([]);
  });

  it('warns about an unknown policy Version but still parses', () => {
    const r = parse({ Version: '2020-01-01', Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] });
    expect(r.statements).toHaveLength(1);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ severity: 'warning' });
    expect(r.errors[0]!.message).toMatch(/2020-01-01/);
    expect(parse({ Version: '2008-10-17', Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] }).errors).toEqual([]);
  });

  it('treats an Unknown (or redacted) policy as unknown: a warning and no guessed statements', () => {
    for (const value of [{ unknown: true, ref: 'var.policy', refs: [] }, { redacted: true }]) {
      const r = parse(value);
      expect(r.unknownPolicy).toBe(true);
      expect(r.statements).toEqual([]);
      expect(r.errors).toHaveLength(1);
      expect(r.errors[0]).toMatchObject({ severity: 'warning' });
    }
  });

  it('rejects a document with more statements than the limit', () => {
    const many = Array.from({ length: 10_001 }, () => ({ Effect: 'Allow', Action: '*', Resource: '*' }));
    const r = parse({ Statement: many });
    expect(r.statements).toEqual([]);
    expect(r.errors[0]!.message).toMatch(/above the limit/);
  });
});

describe('serializePolicy', () => {
  it('writes a 2012-10-17 document with the NOT forms, principals and conditions', () => {
    const { statements } = parse({
      Statement: [
        { Sid: 'A', Effect: 'Deny', NotAction: 'iam:*', NotResource: 'arn:aws:s3:::keep', Condition: { Bool: { 'aws:SecureTransport': 'false' } } },
        { Effect: 'Allow', Principal: '*', Action: 'sts:AssumeRole' },
        { Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::1:root' }, Action: 'sts:AssumeRole' },
      ],
    });
    expect(serializePolicy(statements)).toEqual({
      Version: '2012-10-17',
      Statement: [
        { Sid: 'A', Effect: 'Deny', NotAction: ['iam:*'], NotResource: ['arn:aws:s3:::keep'], Condition: { Bool: { 'aws:SecureTransport': ['false'] } } },
        { Effect: 'Allow', Action: ['sts:AssumeRole'], Principal: '*' },
        { Effect: 'Allow', Action: ['sts:AssumeRole'], Principal: { AWS: ['arn:aws:iam::1:root'] } },
      ],
    });
  });

  it('keeps a condition operator or key called __proto__ as data', () => {
    const { statements } = parse(JSON.parse('{"Statement":[{"Effect":"Allow","Action":"*","Resource":"*","Condition":{"__proto__":{"__proto__":"x"}}}]}'));
    expect(statements[0]!.conditions).toEqual([{ operator: '__proto__', key: '__proto__', values: ['x'] }]);
    const back = parse(serializePolicy(statements));
    expect(back.statements).toEqual(statements);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('serializes an empty list to an empty statement list', () => {
    expect(serializePolicy([])).toEqual({ Version: '2012-10-17', Statement: [] });
  });
});
