import { describe, expect, it } from 'vitest';
import { isHclSafe, placeholderOf, resolveParameters, validateValue, type ParameterSpec } from '../../src/remediation/parameters';
import type { ParameterDecl } from '../../src/remediation';

const decl = (over: Partial<ParameterDecl>): ParameterDecl => ({ name: 'p', label: 'p', description: 'd', placeholder: '<P>', kind: 'cidr', required: true, ...over });

describe('cidr', () => {
  it.each(['10.0.0.0/24', '192.168.1.0/16', '203.0.113.7/32', '10.0.0.0/8'])('accepts %s', (v) => expect(validateValue(decl({ family: 4 }), v)).toBeNull());
  it.each(['0.0.0.0/0', '10.0.0.0/4', '10.0.0.0', '10.0.0.0/33', '300.1.1.1/24', 'not-a-cidr', '10.0.0.0/24/1'])('rejects %s', (v) => expect(validateValue(decl({ family: 4 }), v)).not.toBeNull());
  it('IPv6: accepts a /48, rejects ::/0 and a broad prefix, and respects the family', () => {
    expect(validateValue(decl({ family: 6 }), '2001:db8::/48')).toBeNull();
    expect(validateValue(decl({ family: 6 }), '::/0')).not.toBeNull();
    expect(validateValue(decl({ family: 6 }), '2001:db8::/16')).not.toBeNull();
    expect(validateValue(decl({ family: 4 }), '2001:db8::/48')).toMatch(/IPv4/);
    expect(validateValue(decl({ family: 6 }), '10.0.0.0/24')).toMatch(/IPv6/);
  });
});

describe('arn and role-arn', () => {
  const arn = decl({ kind: 'arn' });
  it.each(['arn:aws:s3:::my-bucket', 'arn:aws:s3:::my-bucket/*', 'arn:aws:dynamodb:us-east-1:123456789012:table/orders'])('accepts %s', (v) => expect(validateValue(arn, v)).toBeNull());
  it.each(['*', 'arn:aws:s3:::*', 'arn:aws:*:::bucket', 'arn:aws:s3:*::bucket', 'arn:aws:s3:::bucket/*/x', 'arn:aws:s3', 'arn:aws:iam::12345:role/x', 'arn:aws:s3:::/*'])('rejects %s', (v) => expect(validateValue(arn, v)).not.toBeNull());
  const role = decl({ kind: 'role-arn' });
  it('role ARNs are exact', () => {
    expect(validateValue(role, 'arn:aws:iam::123456789012:role/asylum-fn-role')).toBeNull();
    expect(validateValue(role, 'arn:aws:iam::123456789012:role/*')).not.toBeNull();
    expect(validateValue(role, 'arn:aws:iam::123456789012:user/bob')).not.toBeNull();
  });
});

describe('repo, branch and lists', () => {
  it('repo and branch reject wildcards', () => {
    expect(validateValue(decl({ kind: 'repo' }), 'example-org/example-repo')).toBeNull();
    expect(validateValue(decl({ kind: 'repo' }), 'example-org/*')).not.toBeNull();
    expect(validateValue(decl({ kind: 'repo' }), 'just-a-name')).not.toBeNull();
    expect(validateValue(decl({ kind: 'branch' }), 'release/1.0')).toBeNull();
    expect(validateValue(decl({ kind: 'branch' }), 'feature/*')).not.toBeNull();
  });
  it('a string-list checks every item with the item kind', () => {
    const list = decl({ kind: 'string-list', itemKind: 'arn' });
    expect(validateValue(list, ['arn:aws:s3:::a', 'arn:aws:s3:::a/*'])).toBeNull();
    expect(validateValue(list, ['arn:aws:s3:::a', '*'])).toMatch(/\*/);
    expect(validateValue(decl({ kind: 'string-list', itemKind: 'action' }), ['s3:GetObject', '*'])).not.toBeNull();
    expect(validateValue(list, 'arn:aws:s3:::a')).toMatch(/list/);
  });
  it('a required value must exist', () => {
    expect(validateValue(decl({ kind: 'repo' }), undefined)).toMatch(/required/);
    expect(validateValue(decl({ kind: 'repo', required: false }), undefined)).toBeNull();
  });
});

describe('text safety', () => {
  it.each(['a"b', 'a\\b', 'a`b', 'a\nb', 'a\rb', '${x}', '%{x}'])('isHclSafe rejects %j', (v) => expect(isHclSafe(v)).toBe(false));
  it('values with those characters are rejected before any kind check', () => {
    expect(validateValue(decl({ kind: 'branch' }), 'main"; rm -rf')).not.toBeNull();
    expect(validateValue(decl({ kind: 'string-list', itemKind: 'arn' }), ['arn:aws:s3:::a${evil}'])).not.toBeNull();
  });
  it('makes placeholders', () => expect(placeholderOf('office cidr')).toBe('<OFFICE_CIDR>'));
});

describe('resolveParameters', () => {
  const spec: ParameterSpec = decl({ name: 'resources', kind: 'string-list', itemKind: 'arn', placeholder: '<RESOURCE_ARN>' });
  it('uses the single suggestion, marked, until the user types a value', () => {
    const withSuggestion: ParameterSpec = { ...spec, suggestion: { value: ['arn:aws:s3:::a'], note: 'confirm' } };
    const a = resolveParameters([withSuggestion], undefined);
    expect(a.complete).toBe(true);
    expect(a.parameters[0]).toMatchObject({ value: ['arn:aws:s3:::a'], suggested: true });
    const b = resolveParameters([withSuggestion], { resources: ['arn:aws:s3:::b'] });
    expect(b.parameters[0]?.value).toEqual(['arn:aws:s3:::b']);
    expect(b.parameters[0]?.suggested).toBeUndefined();
  });
  it('a missing value is incomplete and shows the placeholder; a bad value keeps its error', () => {
    const missing = resolveParameters([spec], undefined);
    expect(missing.complete).toBe(false);
    expect(missing.values.resources).toEqual(['<RESOURCE_ARN>']);
    const bad = resolveParameters([spec], { resources: ['*'] });
    expect(bad.complete).toBe(false);
    expect(bad.parameters[0]?.error).toBeDefined();
    expect(bad.parameters[0]?.value).toBeUndefined();
  });
});
