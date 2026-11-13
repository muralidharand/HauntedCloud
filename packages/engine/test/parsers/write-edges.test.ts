import { describe, expect, it } from 'vitest';
import { linkResources, type LinkResult } from '../../src/parsers/aws/linker';
import { mapResources } from '../../src/parsers/aws/mapper';
import { WRITE_PROBES } from '../../src/parsers/aws/action-classes';
import type { RawResource, RawValue } from '../../src/parsers/types';

const unknown = (): RawValue => ({ unknown: true, ref: 'x', refs: [] });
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
const kindsTo = (r: LinkResult, from: string, to: string): string[] =>
  (get(r, from).relationships ?? []).filter((x) => x.to === to).map((x) => x.kind).sort();
const policy = (...statements: Array<Record<string, unknown>>): string => JSON.stringify({ Version: '2012-10-17', Statement: statements });
const allow = (action: string | string[], resource: string | string[] = '*', extra: Record<string, unknown> = {}) => ({ Effect: 'Allow', Action: action, Resource: resource, ...extra });
const deny = (action: string | string[], resource: string | string[] = '*') => ({ Effect: 'Deny', Action: action, Resource: resource });
const role = (name: string) =>
  res('aws_iam_role', name, { name, assume_role_policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'ec2.amazonaws.com' }, Action: 'sts:AssumeRole' }] }) });
const inline = (roleResource: RawResource, ...statements: Array<Record<string, unknown>>) =>
  res('aws_iam_role_policy', `${roleResource.address.split('.')[1]}_policy`, { name: 'p', policy: policy(...statements), role: unknown() }, { role: [roleResource.address] });
const withPolicy = (...statements: Array<Record<string, unknown>>): RawResource[] => {
  const r = role('actor');
  return [r, inline(r, ...statements)];
};
const bucket = res('aws_s3_bucket', 'b', { bucket: 'b' });
const table = res('aws_dynamodb_table', 't', { name: 't' });
const secret = res('aws_secretsmanager_secret', 's', { name: 's' });
const ACTOR = 'aws_iam_role.actor';

describe('write probes', () => {
  it('cover exactly s3, dynamodb and secrets-manager (never compute, never rds)', () => {
    expect(Object.keys(WRITE_PROBES).sort()).toEqual(['dynamodb', 's3', 'secrets-manager']);
  });
});

describe('write edges', () => {
  it('s3:* on * gives read and write to the same bucket (the haunted-house case)', () => {
    const r = link(...withPolicy(allow('s3:*')), bucket);
    expect(kindsTo(r, ACTOR, 'aws_s3_bucket.b')).toEqual(['read', 'write']);
    const write = get(r, ACTOR).relationships?.find((x) => x.kind === 'write');
    expect(write?.confidence).toBeUndefined(); // certain
    expect(write?.evidence.statement).toContain('Allow s3:*');
  });
  it('s3:GetObject alone gives read only, s3:PutObject alone gives write only', () => {
    expect(kindsTo(link(...withPolicy(allow('s3:GetObject')), bucket), ACTOR, 'aws_s3_bucket.b')).toEqual(['read']);
    expect(kindsTo(link(...withPolicy(allow('s3:PutObject')), bucket), ACTOR, 'aws_s3_bucket.b')).toEqual(['write']);
  });
  it('needs the object ARN: a policy on the bucket ARN alone does not grant s3:PutObject', () => {
    expect(kindsTo(link(...withPolicy(allow('s3:PutObject', 'arn:aws:s3:::b')), bucket), ACTOR, 'aws_s3_bucket.b')).toEqual([]);
    expect(kindsTo(link(...withPolicy(allow('s3:PutObject', 'arn:aws:s3:::b/*')), bucket), ACTOR, 'aws_s3_bucket.b')).toEqual(['write']);
  });
  it('an explicit Deny removes the write edge and keeps the read edge', () => {
    const r = link(...withPolicy(allow('s3:*'), deny('s3:PutObject')), bucket);
    expect(kindsTo(r, ACTOR, 'aws_s3_bucket.b')).toEqual(['read']);
  });
  it('a conditional Allow gives a conditional write edge', () => {
    const r = link(...withPolicy(allow('s3:PutObject', '*', { Condition: { StringEquals: { 'aws:PrincipalTag/team': 'data' } } })), bucket);
    const write = get(r, ACTOR).relationships?.find((x) => x.kind === 'write');
    expect(write?.confidence).toBe('conditional');
  });
  it('DynamoDB and Secrets Manager use their own probes', () => {
    const r = link(...withPolicy(allow(['dynamodb:PutItem', 'secretsmanager:PutSecretValue'])), table, secret);
    expect(kindsTo(r, ACTOR, 'aws_dynamodb_table.t')).toEqual(['write']);
    expect(kindsTo(r, ACTOR, 'aws_secretsmanager_secret.s')).toEqual(['write']);
  });
  it('a read-only action does not give a write edge on DynamoDB or secrets', () => {
    const r = link(...withPolicy(allow(['dynamodb:GetItem', 'secretsmanager:GetSecretValue'])), table, secret);
    expect(kindsTo(r, ACTOR, 'aws_dynamodb_table.t')).toEqual(['read']);
    expect(kindsTo(r, ACTOR, 'aws_secretsmanager_secret.s')).toEqual(['read']);
  });
  it('never creates a write edge to a compute node or an RDS instance', () => {
    const fn = res('aws_lambda_function', 'fn', { function_name: 'fn' });
    const db = res('aws_db_instance', 'db', { identifier: 'db', iam_database_authentication_enabled: true });
    const r = link(...withPolicy(allow('*')), fn, db);
    expect(kindsTo(r, ACTOR, 'aws_lambda_function.fn')).not.toContain('write');
    expect(kindsTo(r, ACTOR, 'aws_db_instance.db')).not.toContain('write');
  });
  it('a role with no policy has no write edges', () => {
    const r = link(role('actor'), bucket);
    expect(get(r, ACTOR).relationships ?? []).toEqual([]);
  });
});
