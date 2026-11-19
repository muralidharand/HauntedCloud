import { describe, expect, it } from 'vitest';
import { UsageError } from '../src/exit-codes';
import { parseFailOn } from '../src/fail-on';
import { parseFormat } from '../src/formats';
import { parseMinRisk, parseTop } from '../src/min-risk';

describe('parseFormat', () => {
  it('defaults to human and accepts one flag', () => {
    expect(parseFormat({})).toBe('human');
    expect(parseFormat({ json: true })).toBe('json');
    expect(parseFormat({ markdown: true })).toBe('markdown');
    expect(parseFormat({ sarif: true })).toBe('sarif');
  });
  it('rejects two formats', () => {
    expect(() => parseFormat({ json: true, sarif: true })).toThrow(UsageError);
  });
});

describe('parseFailOn', () => {
  it('has per-command defaults', () => {
    expect(parseFailOn(undefined, 'scan')).toBe('never');
    expect(parseFailOn(undefined, 'diff')).toBe('new-path');
  });
  it('accepts the four values on diff and three on scan', () => {
    for (const v of ['new-path', 'critical', 'high', 'never']) expect(parseFailOn(v, 'diff')).toBe(v);
    for (const v of ['critical', 'high', 'never']) expect(parseFailOn(v, 'scan')).toBe(v);
  });
  it('rejects new-path on scan and unknown values, listing the valid ones', () => {
    expect(() => parseFailOn('new-path', 'scan')).toThrow(UsageError);
    expect(() => parseFailOn('low', 'diff')).toThrow(/new-path, critical, high, never/);
  });
});

describe('parseMinRisk and parseTop', () => {
  it('accepts integers from 0 to 100', () => {
    expect(parseMinRisk(undefined)).toBeUndefined();
    expect(parseMinRisk('0')).toBe(0);
    expect(parseMinRisk('100')).toBe(100);
  });
  it('rejects everything else', () => {
    for (const v of ['101', '-1', '4.5', 'abc', '', '1e2']) expect(() => parseMinRisk(v)).toThrow(UsageError);
    expect(() => parseTop('0', 5)).toThrow(UsageError);
    expect(parseTop(undefined, 5)).toBe(5);
    expect(parseTop('3', 5)).toBe(3);
  });
});
