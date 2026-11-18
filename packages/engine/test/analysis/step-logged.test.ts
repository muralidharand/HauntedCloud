import { describe, expect, it } from 'vitest';
import { analyzeAttackPaths, stepLogged, INTERNET_ID } from '../../src/index';
import { edge, graph, node } from './graph-helpers';

type L = boolean | null;
const e = (logged: L): { logged: L } => ({ logged });

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

describe('stepLogged (least-logged edge)', () => {
  it('read unlogged + write logged on one pair is false', () => {
    expect(stepLogged([e(false), e(true)])).toBe(false);
  });
  it('null and true mix is null', () => {
    expect(stepLogged([e(null), e(true)])).toBeNull();
  });
  it('false wins over null', () => {
    expect(stepLogged([e(null), e(false)])).toBe(false);
  });
  it('all true is true', () => {
    expect(stepLogged([e(true), e(true)])).toBe(true);
  });
  it('every permutation gives the same value', () => {
    const values: L[] = [true, false, null];
    for (const a of values) {
      for (const b of values) {
        for (const c of values) {
          const expected = stepLogged([e(a), e(b), e(c)]);
          for (const p of permutations([e(a), e(b), e(c)])) expect(stepLogged(p)).toBe(expected);
        }
      }
    }
  });
});

describe('attack path steps carry the least-logged value', () => {
  it('a step with a logged write and an unlogged read is not logged; edge values stay per edge', () => {
    const nodes = [node(INTERNET_ID, 'internet'), node('identity:a.r', 'identity'), node('data:a.b', 'data', 0.9)];
    const read = { ...edge('identity:a.r', 'data:a.b', 'read'), logged: false };
    const write = { ...edge('identity:a.r', 'data:a.b', 'write'), logged: true };
    const g = graph(nodes, [edge(INTERNET_ID, 'identity:a.r', 'assume'), write, read]);
    const [path] = analyzeAttackPaths(g).attackPaths;
    const last = path?.steps[1];
    expect(last?.logged).toBe(false);
    expect(last?.edges.map((x) => [x.kind, x.logged])).toEqual([
      ['read', false],
      ['write', true],
    ]);
    expect(path?.steps[0]?.logged).toBeNull();
  });
});
