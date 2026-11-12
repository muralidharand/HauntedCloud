import { describe, expect, it } from 'vitest';
import {
  INTERNET_ID,
  assumeEdge,
  compareStrings,
  credentialEdge,
  escalateEdge,
  invokeEdge,
  looksLikeNodeId,
  networkEdge,
  nodeId,
  passRoleEdge,
  promptEdge,
  readEdge,
  runsAsEdge,
  writeEdge,
  type EdgeKind,
} from '../../src/index';
import { ev } from '../helpers';

describe('node ids', () => {
  it('formats as <type>:<address>, internet is fixed', () => {
    expect(nodeId('data', 'aws_s3_bucket.a')).toBe('data:aws_s3_bucket.a');
    expect(nodeId('internet', 'whatever')).toBe(INTERNET_ID);
  });
  it('differs for different addresses', () => {
    expect(nodeId('data', 'a')).not.toBe(nodeId('data', 'b'));
  });
  it('compares by code unit, not locale', () => {
    expect(compareStrings('B', 'a')).toBe(-1); // 'B' (66) < 'a' (97) in code units
    expect(compareStrings('a', 'a')).toBe(0);
    expect(['b', 'B', 'a', 'A'].sort(compareStrings)).toEqual(['A', 'B', 'a', 'b']);
  });
  it('detects addresses that look like node ids', () => {
    expect(looksLikeNodeId('data:foo')).toBe(true);
    expect(looksLikeNodeId('internet:foo')).toBe(true);
    expect(looksLikeNodeId('prod/aws_s3_bucket.logs')).toBe(false);
    expect(looksLikeNodeId('database')).toBe(false);
  });
});

describe('edge helpers', () => {
  const cases: Array<[EdgeKind, ReturnType<typeof networkEdge>]> = [
    ['network', networkEdge('t', ev())],
    ['runs-as', runsAsEdge('t', ev())],
    ['assume', assumeEdge('t', ev())],
    ['pass-role', passRoleEdge('t', ev())],
    ['escalate', escalateEdge('t', ev())],
    ['read', readEdge('t', ev())],
    ['write', writeEdge('t', ev())],
    ['invoke', invokeEdge('t', ev())],
    ['credential', credentialEdge('t', ev())],
    ['prompt', promptEdge('t', ev())],
  ];
  it.each(cases)('%s helper sets kind and target', (kind, rel) => {
    expect(rel.kind).toBe(kind);
    expect(rel.to).toBe('t');
  });
  it('leaves weight to the builder except runs-as', () => {
    expect(networkEdge('t', ev()).weight).toBeUndefined();
    expect(runsAsEdge('t', ev(), 'v1').weight).toBe(1);
    expect(runsAsEdge('t', ev(), 'v2-required').weight).toBe(3);
    expect(runsAsEdge('t', ev(), 'unknown').weight).toBe(2);
    expect(runsAsEdge('t', ev(), 'v1', { weight: 5 }).weight).toBe(5);
  });
  it('passes overrides through', () => {
    const rel = readEdge('t', ev(), { weight: 4, technique: 'X', logged: true, confidence: 'conditional' });
    expect(rel).toMatchObject({ weight: 4, technique: 'X', logged: true, confidence: 'conditional' });
    expect(readEdge('t', ev())).not.toHaveProperty('confidence');
  });
});
