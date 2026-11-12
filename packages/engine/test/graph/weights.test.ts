import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EDGE_WEIGHTS,
  DEFAULT_TECHNIQUES,
  EDGE_KINDS,
  buildGraph,
  defaultWeight,
  runsAsWeight,
  GraphBuildError,
} from '../../src/index';
import { ev, res } from '../helpers';

describe('default edge weights', () => {
  it('matches the spec literally', () => {
    expect(DEFAULT_EDGE_WEIGHTS).toEqual({
      network: 1, credential: 1, read: 1, write: 1,
      'runs-as': 2, assume: 2, invoke: 2,
      'pass-role': 3, escalate: 3, prompt: 3,
    });
  });
  it('matches the table in .kiro/steering/graph-model.md', () => {
    const md = readFileSync(new URL('../../../../.kiro/steering/graph-model.md', import.meta.url), 'utf8');
    const section = md.split('### Default edge weights')[1]!.split('###')[0]!;
    const rows = [...section.matchAll(/^\| `([a-z-]+)` \| (\d+)/gm)];
    expect(rows.length).toBe(EDGE_KINDS.length);
    for (const [, kind, weight] of rows) {
      expect(DEFAULT_EDGE_WEIGHTS[kind as keyof typeof DEFAULT_EDGE_WEIGHTS]).toBe(Number(weight));
    }
  });
  it('has a positive default for every kind', () => {
    for (const k of EDGE_KINDS) expect(defaultWeight(k)).toBeGreaterThan(0);
  });
  it('runsAsWeight follows IMDS mode', () => {
    expect(runsAsWeight('v1')).toBe(1);
    expect(runsAsWeight('v2-required')).toBe(3);
    expect(runsAsWeight('unknown')).toBe(2);
  });
});

describe('default techniques', () => {
  it('matches graph-model.md', () => {
    expect(DEFAULT_TECHNIQUES).toEqual({
      network: 'T1190', 'runs-as': 'T1552.005', assume: 'T1078.004', 'pass-role': 'T1548', escalate: 'T1098',
      read: 'T1530', write: 'T1565', invoke: 'T1648', credential: 'T1552', prompt: 'OWASP LLM01',
    });
  });
});

describe('weights in the builder', () => {
  const two = (weight?: number) => [
    res('a', { relationships: [{ to: 'b', kind: 'pass-role', evidence: ev(), ...(weight === undefined ? {} : { weight }) }] }),
    res('b'),
  ];
  it('uses the per-kind default when no weight is given', () => {
    expect(buildGraph(two()).graph.edges[0]!.weight).toBe(3);
  });
  it('uses an explicit override', () => {
    expect(buildGraph(two(7)).graph.edges[0]!.weight).toBe(7);
    expect(buildGraph(two(10)).graph.edges[0]!.weight).toBe(10);
  });
  it.each([0, -1, 10.1, NaN, Infinity])('rejects weight %s with INVALID_WEIGHT', (w) => {
    expect(() => buildGraph(two(w))).toThrowError(GraphBuildError);
    try {
      buildGraph(two(w));
    } catch (e) {
      expect((e as GraphBuildError).code).toBe('INVALID_WEIGHT');
      expect((e as GraphBuildError).message).toContain('"a"');
    }
  });
});
