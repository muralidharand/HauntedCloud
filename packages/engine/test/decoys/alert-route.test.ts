import { describe, expect, it } from 'vitest';
import type { RawValue } from '../../src/parsers/types';
import { decoyRaws, labScan, type DecoyOptions } from './helpers';

const wired = (options: DecoyOptions = {}): boolean | null | undefined => labScan(decoyRaws(options)).result.decoys[0]?.alertWired;
const UNKNOWN: RawValue = { unknown: true, ref: 'x', refs: [] };

describe('alertWired', () => {
  it('is true when a rule, a target and a topic policy are in place and the touch step is recorded', () => {
    expect(wired()).toBe(true);
  });

  it('is false without a recorded touch step, whatever the wiring', () => {
    const lab = labScan(decoyRaws(), (raw) => raw.filter((r) => r.awsType !== 'aws_cloudtrail'));
    expect(lab.result.decoys[0]?.alertWired).toBe(false);
  });

  it('is false for a rule in the default state (read-only management events do not match it)', () => {
    expect(wired({ ruleState: 'ENABLED' })).toBe(false);
    expect(wired({ ruleState: 'DISABLED' })).toBe(false);
  });

  it('is false when the pattern does not list GetSecretValue, or filters another secret', () => {
    expect(wired({ eventNames: ['DescribeSecret'] })).toBe(false);
    expect(wired({ secretIdFilter: [{ wildcard: '*another/secret*' }] })).toBe(false);
  });

  it('accepts a wider pattern that still contains the decoy (no identifier filter, name, prefix)', () => {
    expect(wired({ secretIdFilter: 'none' })).toBe(true);
    expect(wired({ secretIdFilter: ['lab/prod/db-admin-backup'] })).toBe(true);
    expect(wired({ secretIdFilter: [{ prefix: 'lab/prod/' }] })).toBe(true);
  });

  it('is false without a target, with a rule on another bus, or without a topic policy', () => {
    expect(wired({ target: false })).toBe(false);
    expect(wired({ bus: 'custom-bus' })).toBe(false);
    expect(wired({ topicPolicy: 'none' })).toBe(false);
  });

  it('is false when the topic policy allows another rule only, true for a glob or an unconditional allow', () => {
    expect(wired({ topicPolicy: 'other-rule' })).toBe(false);
    expect(wired({ topicPolicy: 'any-rule-glob' })).toBe(true);
    expect(wired({ topicPolicy: 'unconditional' })).toBe(true);
  });

  it('is null when the pattern or the rule name needed to match the policy is unknown', () => {
    expect(wired({ pattern: UNKNOWN })).toBeNull();
    expect(wired({ ruleName: 'none' })).toBeNull();
    expect(wired({ ruleName: 'none', topicPolicy: 'unconditional' })).toBe(true);
  });

  it('is null (not true) when the pattern uses $or, which this check does not evaluate', () => {
    expect(wired({ pattern: JSON.stringify({ $or: [{ source: ['aws.secretsmanager'] }] }) })).toBeNull();
  });
});
