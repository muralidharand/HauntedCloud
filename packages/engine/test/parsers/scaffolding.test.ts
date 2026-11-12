import { describe, expect, it } from 'vitest';
import { mergeSources, type SourceError } from '../../src/index';
import { safeJsonParse } from '../../src/parsers/limits';
import {
  isRedacted,
  isUnknown,
  refsAt,
  refsUnder,
  valueAt,
  type RawResource,
} from '../../src/parsers/types';

const raw: RawResource = {
  address: 'aws_instance.web',
  awsType: 'aws_instance',
  attributes: {
    ami: 'ami-1',
    metadata_options: [{ http_tokens: 'optional' }],
    role: { unknown: true, ref: 'aws_iam_role.fn.arn', refs: ['aws_iam_role.fn'] },
    password: { redacted: true },
    nested: { list: ['a', 'b'], flag: false, nothing: null },
  },
  refs: {
    role: ['aws_iam_role.fn'],
    'default_action.0.target_group_arn': ['aws_lb_target_group.legacy'],
    'default_action.1.target_group_arn': ['aws_lb_target_group.other'],
    ingress: ['aws_security_group.lb'],
  },
  source: { file: 'plan.json', line: 0 },
};

describe('valueAt', () => {
  it('reads scalars, nested keys and array indexes', () => {
    expect(valueAt(raw, 'ami')).toBe('ami-1');
    expect(valueAt(raw, 'metadata_options.0.http_tokens')).toBe('optional');
    expect(valueAt(raw, 'nested.list.1')).toBe('b');
    expect(valueAt(raw, 'nested.flag')).toBe(false);
    expect(valueAt(raw, 'nested.nothing')).toBeNull();
  });
  it('returns undefined for absent paths, bad indexes and prototype keys', () => {
    expect(valueAt(raw, 'missing')).toBeUndefined();
    expect(valueAt(raw, 'metadata_options.5.http_tokens')).toBeUndefined();
    expect(valueAt(raw, 'metadata_options.http_tokens')).toBeUndefined();
    expect(valueAt(raw, 'ami.deeper')).toBeUndefined();
    expect(valueAt(raw, 'constructor')).toBeUndefined();
    expect(valueAt(raw, '__proto__')).toBeUndefined();
  });
  it('returns a sentinel when the path ends on it, and cannot continue through it', () => {
    expect(isUnknown(valueAt(raw, 'role'))).toBe(true);
    expect(isRedacted(valueAt(raw, 'password'))).toBe(true);
    expect(valueAt(raw, 'role.refs')).toBeUndefined();
    expect(valueAt(raw, 'password.redacted')).toBeUndefined();
  });
});

describe('refsAt / refsUnder', () => {
  it('returns resolved references for an exact path, [] otherwise', () => {
    expect(refsAt(raw, 'role')).toEqual(['aws_iam_role.fn']);
    expect(refsAt(raw, 'nope')).toEqual([]);
    expect(refsAt(raw, 'constructor')).toEqual([]);
  });
  it('collects references under a prefix, sorted and de-duplicated', () => {
    expect(refsUnder(raw, 'default_action')).toEqual(['aws_lb_target_group.legacy', 'aws_lb_target_group.other']);
    expect(refsUnder(raw, 'ingress')).toEqual(['aws_security_group.lb']);
    expect(refsUnder(raw, 'default')).toEqual([]);
  });
});

describe('sentinels', () => {
  it('are recognised only when well formed', () => {
    expect(isUnknown({ unknown: true, ref: 'x', refs: [] })).toBe(true);
    expect(isUnknown({ unknown: false })).toBe(false);
    expect(isUnknown(null)).toBe(false);
    expect(isUnknown('unknown')).toBe(false);
    expect(isRedacted({ redacted: true })).toBe(true);
    expect(isRedacted({ redacted: 1 })).toBe(false);
  });
});

describe('safeJsonParse', () => {
  it('parses JSON text and accepts already-parsed objects', () => {
    expect(safeJsonParse('{"a":[1,2]}')).toEqual({ ok: true, value: { a: [1, 2] } });
    const obj = { a: 1 };
    expect(safeJsonParse(obj)).toEqual({ ok: true, value: obj });
    expect(safeJsonParse([1, 2])).toEqual({ ok: true, value: [1, 2] });
  });
  it.each([[''], ['{'], ['{"a":'], ['not json'], ['{"a":1}}'], ['\u0000\u0001']])('reports malformed text %j without throwing', (text) => {
    const r = safeJsonParse(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/invalid JSON/);
  });
  it.each([[42], [null], [undefined], [true], [Symbol('x')]])('rejects non-JSON input %s', (value) => {
    expect(safeJsonParse(value).ok).toBe(false);
  });
  it('rejects text above the character limit', () => {
    const r = safeJsonParse('"' + 'a'.repeat(50) + '"', { maxChars: 10 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/larger than the limit/);
  });
  it('rejects text nested deeper than the limit before parsing it', () => {
    const deep = '['.repeat(200_000) + ']'.repeat(200_000);
    const r = safeJsonParse(deep);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/nested deeper/);
  });
  it('does not count brackets inside strings, including escaped quotes', () => {
    const text = JSON.stringify({ a: '[[[[[[[[[[' + '\\"' + '{{{{{{{{{{' });
    expect(safeJsonParse(text, { maxDepth: 3 }).ok).toBe(true);
  });
  it('accepts nesting exactly at the limit and rejects one level above', () => {
    expect(safeJsonParse('[[[1]]]', { maxDepth: 3 }).ok).toBe(true);
    expect(safeJsonParse('[[[[1]]]]', { maxDepth: 3 }).ok).toBe(false);
  });
  it('rejects objects nested too deeply and cyclic objects without hanging', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 500; i++) deep = [deep];
    expect(safeJsonParse(deep).ok).toBe(false);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    cyclic.other = [cyclic, cyclic];
    expect(safeJsonParse(cyclic).ok).toBe(false);
  });
});

describe('SourceError severity', () => {
  it('is optional, so existing errors keep working, and survives mergeSources', () => {
    const warning: SourceError = { source: 'a', message: 'w', severity: 'warning' };
    const plain: SourceError = { source: 'a', message: 'e' };
    const merged = mergeSources([{ resources: [], errors: [warning, plain] }]);
    expect(merged.errors).toEqual([warning, plain]);
    expect(merged.errors[1]!.severity).toBeUndefined();
  });
});
