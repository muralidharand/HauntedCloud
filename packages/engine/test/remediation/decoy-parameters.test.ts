import { describe, expect, it } from 'vitest';
import { PARAMETER_KINDS, validateValue } from '../../src/remediation';
import type { ParameterDecl } from '../../src/remediation';

const decl = (kind: ParameterDecl['kind'], required = true): ParameterDecl => ({ name: 'p', label: 'p', description: 'p', placeholder: '<P>', kind, required });
const ok = (kind: ParameterDecl['kind'], v: string): boolean => validateValue(decl(kind), v) === null;

describe('parameter kinds of the decoy generators', () => {
  it('secret-name: 1 to 512 of letters, digits and /_+=.@-, no edge or double slash', () => {
    for (const v of ['prod/db-admin-backup', 'a', 'x.y@z=1+2_3', 'a'.repeat(512)]) expect(ok('secret-name', v), v).toBe(true);
    for (const v of ['', '/lead', 'trail/', 'a//b', 'has space', 'quo"te', 'back\\slash', '${x}', 'a'.repeat(513)]) expect(ok('secret-name', v), v).toBe(false);
  });
  it('email', () => {
    for (const v of ['soc@example.com', 'a.b+c@sub.example.org']) expect(ok('email', v), v).toBe(true);
    for (const v of ['', 'no-at.example.com', 'a@b', 'a b@example.com', 'a"b@example.com', 'a@exa<mple>.com', `${'a'.repeat(250)}@e.co`]) expect(ok('email', v), v).toBe(false);
  });
  it('account-id is exactly 12 digits', () => {
    expect(ok('account-id', '123456789012')).toBe(true);
    for (const v of ['12345678901', '1234567890123', 'abcdefghijkl', '']) expect(ok('account-id', v), v).toBe(false);
  });
  it('region is a Region code', () => {
    for (const v of ['us-east-1', 'eu-west-3', 'ap-southeast-2', 'us-gov-west-1']) expect(ok('region', v), v).toBe(true);
    for (const v of ['us-east', 'US-EAST-1', 'useast1', '', 'us-east-1a']) expect(ok('region', v), v).toBe(false);
  });
  it('an optional empty value is valid, a required one is not', () => {
    expect(validateValue(decl('email', false), '')).toBeNull();
    expect(validateValue(decl('email', true), '')).not.toBeNull();
    expect(Object.keys(PARAMETER_KINDS)).toEqual(expect.arrayContaining(['secret-name', 'email', 'account-id', 'region']));
  });
});
