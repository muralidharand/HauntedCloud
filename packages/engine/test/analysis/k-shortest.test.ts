import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { collapseEdges } from '../../src/analysis/collapse';
import { kShortestSimplePaths } from '../../src/analysis/k-shortest';
import type { Edge } from '../../src/index';
import { edge, graph, node } from './graph-helpers';

const ids = (names: string[]) => names.map((n) => node(n, 'compute'));
const build = (names: string[], edges: Array<[string, string, number?, Edge['confidence']?]>) =>
  collapseEdges(graph(ids(names), edges.map(([f, t, w = 1, c = 'certain']) => edge(f, t, 'network', w, c))));
const paths = (g: ReturnType<typeof build>, from: string, to: string, k: number) => kShortestSimplePaths(g, from, to, k).map((p) => `${p.nodes.join('>')}=${p.weight}`);

describe('kShortestSimplePaths: hand-made graphs', () => {
  it('a chain has one path', () => {
    const g = build(['a', 'b', 'c'], [['a', 'b', 2], ['b', 'c', 3]]);
    expect(paths(g, 'a', 'c', 5)).toEqual(['a>b>c=5']);
  });
  it('a diamond gives both routes, cheapest first', () => {
    const g = build(['a', 'b', 'c', 'd'], [['a', 'b', 1], ['b', 'd', 1], ['a', 'c', 2], ['c', 'd', 2]]);
    expect(paths(g, 'a', 'd', 5)).toEqual(['a>b>d=2', 'a>c>d=4']);
  });
  it('k = 1 gives only the shortest, k above the path count gives all of them', () => {
    const g = build(['a', 'b', 'c', 'd'], [['a', 'b', 1], ['b', 'd', 1], ['a', 'c', 2], ['c', 'd', 2]]);
    expect(paths(g, 'a', 'd', 1)).toEqual(['a>b>d=2']);
    expect(paths(g, 'a', 'd', 100)).toHaveLength(2);
  });
  it('k below 1 or not an integer gives nothing', () => {
    const g = build(['a', 'b'], [['a', 'b']]);
    expect(kShortestSimplePaths(g, 'a', 'b', 0)).toEqual([]);
    expect(kShortestSimplePaths(g, 'a', 'b', -1)).toEqual([]);
    expect(kShortestSimplePaths(g, 'a', 'b', 1.5)).toEqual([]);
  });
  it('a ladder with rungs gives all four routes, all of weight 3, ordered by node sequence', () => {
    // two rails a > b1 > b2 > z and a > c1 > c2 > z, with rungs b1 > c2 and c1 > b2
    const g = build(
      ['a', 'b1', 'b2', 'c1', 'c2', 'z'],
      [['a', 'b1'], ['b1', 'b2'], ['b2', 'z'], ['a', 'c1'], ['c1', 'c2'], ['c2', 'z'], ['b1', 'c2'], ['c1', 'b2']],
    );
    expect(paths(g, 'a', 'z', 10)).toEqual(['a>b1>b2>z=3', 'a>b1>c2>z=3', 'a>c1>b2>z=3', 'a>c1>c2>z=3']);
  });
  it('cycles never produce a repeated node', () => {
    const g = build(['a', 'b', 'c', 'd'], [['a', 'b'], ['b', 'c'], ['c', 'b'], ['c', 'd'], ['b', 'a'], ['d', 'a']]);
    const result = kShortestSimplePaths(g, 'a', 'd', 10);
    expect(result.map((p) => p.nodes.join('>'))).toEqual(['a>b>c>d']);
    for (const p of result) expect(new Set(p.nodes).size).toBe(p.nodes.length);
  });
  it('a path may pass through another target-like node (the jewel list is the caller\'s business)', () => {
    const g = build(['a', 'j1', 'j2'], [['a', 'j1'], ['j1', 'j2']]);
    expect(paths(g, 'a', 'j2', 5)).toEqual(['a>j1>j2=2']);
    expect(paths(g, 'a', 'j1', 5)).toEqual(['a>j1=1']);
  });
  it('an unreachable target, a missing node and source = target give nothing', () => {
    const g = build(['a', 'b', 'c'], [['a', 'b']]);
    expect(paths(g, 'a', 'c', 5)).toEqual([]);
    expect(paths(g, 'a', 'nope', 5)).toEqual([]);
    expect(paths(g, 'nope', 'a', 5)).toEqual([]);
    expect(paths(g, 'a', 'a', 5)).toEqual([]);
  });
  it('a direct neighbour with a longer detour gives both, direct first', () => {
    const g = build(['a', 'b', 'c'], [['a', 'c', 1], ['a', 'b', 1], ['b', 'c', 1]]);
    expect(paths(g, 'a', 'c', 5)).toEqual(['a>c=1', 'a>b>c=2']);
  });
  it('equal weights are ordered by the node sequence, and the order is the same for any edge input order', () => {
    const edges: Array<[string, string]> = [['a', 'x'], ['x', 'z'], ['a', 'y'], ['y', 'z'], ['a', 'w'], ['w', 'z']];
    const forward = paths(build(['a', 'w', 'x', 'y', 'z'], edges), 'a', 'z', 3);
    const backward = paths(build(['z', 'y', 'x', 'w', 'a'], [...edges].reverse()), 'a', 'z', 3);
    expect(forward).toEqual(['a>w>z=2', 'a>x>z=2', 'a>y>z=2']);
    expect(backward).toEqual(forward);
  });
  it('with ties at the cutoff, returns the k smallest weights, deterministically', () => {
    const g = build(['a', 'b', 'c', 'd', 'z'], [['a', 'z', 1], ['a', 'b', 1], ['b', 'z', 2], ['a', 'c', 1], ['c', 'z', 2], ['a', 'd', 1], ['d', 'z', 2]]);
    const result = kShortestSimplePaths(g, 'a', 'z', 2);
    expect(result.map((p) => p.weight)).toEqual([1, 3]);
    expect(kShortestSimplePaths(g, 'a', 'z', 2)).toEqual(result);
  });
  it('conditional edges rank harder: a conditional shortcut loses to a certain route of the same stored weight sum', () => {
    // shortcut a>z has stored weight 2 but is conditional (effective 3); route a>b>z has weight 1 + 1 = 2
    const g = build(['a', 'b', 'z'], [['a', 'z', 2, 'conditional'], ['a', 'b', 1], ['b', 'z', 1]]);
    expect(paths(g, 'a', 'z', 5)).toEqual(['a>b>z=2', 'a>z=3']);
  });
  it('uses the search weight of a collapsed step (the cheaper of its parallel edges)', () => {
    const g = collapseEdges(graph(ids(['a', 'b']), [edge('a', 'b', 'read', 3), edge('a', 'b', 'write', 1)]));
    expect(kShortestSimplePaths(g, 'a', 'b', 5).map((p) => p.weight)).toEqual([1]);
  });
});

// ---------------------------------------------------------------------------
// Against brute force
// ---------------------------------------------------------------------------

interface Brute {
  key: string;
  weight: number;
}

function bruteForce(n: number, weights: Map<string, number>): Brute[] {
  const out = new Map<number, number[]>();
  for (const key of weights.keys()) {
    const [from, to] = key.split('>').map(Number) as [number, number];
    out.set(from, [...(out.get(from) ?? []), to]);
  }
  const found: Brute[] = [];
  const visit = (at: number, trail: number[], weight: number): void => {
    if (at === n - 1) {
      found.push({ key: trail.map((i) => `n${i}`).join('>'), weight });
      return;
    }
    for (const to of out.get(at) ?? []) {
      if (trail.includes(to)) continue;
      visit(to, [...trail, to], weight + (weights.get(`${at}>${to}`) as number));
    }
  };
  visit(0, [0], 0);
  return found.sort((a, b) => a.weight - b.weight || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

const graphArb = fc
  .integer({ min: 2, max: 7 })
  .chain((n) =>
    fc.record({
      n: fc.constant(n),
      edges: fc.uniqueArray(
        fc.record({ from: fc.integer({ min: 0, max: n - 1 }), to: fc.integer({ min: 0, max: n - 1 }), weight: fc.integer({ min: 1, max: 4 }) }),
        { selector: (e) => `${e.from}>${e.to}`, maxLength: 20 },
      ),
      k: fc.integer({ min: 1, max: 8 }),
    }),
  );

describe('kShortestSimplePaths against brute force (property)', () => {
  it('returns the k smallest weights, valid simple paths, sorted; the exact set when the cutoff is not tied', () => {
    fc.assert(
      fc.property(graphArb, ({ n, edges, k }) => {
        const names = Array.from({ length: n }, (_, i) => `n${i}`);
        const usable = edges.filter((e) => e.from !== e.to);
        const weights = new Map(usable.map((e) => [`${e.from}>${e.to}`, e.weight]));
        const g = collapseEdges(graph(ids(names), usable.map((e) => edge(`n${e.from}`, `n${e.to}`, 'network', e.weight))));

        const all = bruteForce(n, weights);
        const result = kShortestSimplePaths(g, 'n0', `n${n - 1}`, k);

        expect(result).toHaveLength(Math.min(k, all.length));
        expect(result.map((p) => p.weight)).toEqual(all.slice(0, result.length).map((p) => p.weight));
        const allKeys = new Set(all.map((p) => p.key));
        const seen = new Set<string>();
        for (const p of result) {
          const key = p.nodes.join('>');
          expect(allKeys.has(key)).toBe(true); // a real simple path
          expect(seen.has(key)).toBe(false); // no duplicates
          seen.add(key);
          expect(new Set(p.nodes).size).toBe(p.nodes.length);
          expect(p.nodes[0]).toBe('n0');
          expect(p.nodes[p.nodes.length - 1]).toBe(`n${n - 1}`);
          expect(p.weight).toBe(all.find((a) => a.key === key)?.weight);
        }
        for (let i = 1; i < result.length; i++) {
          const a = result[i - 1]!;
          const b = result[i]!;
          expect(a.weight < b.weight || (a.weight === b.weight && a.nodes.join('>') <= b.nodes.join('>'))).toBe(true);
        }
        const cutoffTied = all.length > k && all[k - 1]!.weight === all[k]!.weight;
        if (!cutoffTied) expect(result.map((p) => p.nodes.join('>'))).toEqual(all.slice(0, result.length).map((p) => p.key));
      }),
      { numRuns: 300 },
    );
  });

  it('is deterministic: the same graph with edges in another order gives the same paths', () => {
    fc.assert(
      fc.property(graphArb, fc.integer(), ({ n, edges, k }, seed) => {
        const names = Array.from({ length: n }, (_, i) => `n${i}`);
        const usable = edges.filter((e) => e.from !== e.to).map((e) => edge(`n${e.from}`, `n${e.to}`, 'network', e.weight));
        const shuffled = [...usable].sort((a, b) => ((a.from + a.to).length * 31 + seed) % 7 - ((b.from + b.to).length * 17 + seed) % 7);
        const a = kShortestSimplePaths(collapseEdges(graph(ids(names), usable)), 'n0', `n${n - 1}`, k);
        const b = kShortestSimplePaths(collapseEdges(graph(ids([...names].reverse()), shuffled.reverse())), 'n0', `n${n - 1}`, k);
        expect(b).toEqual(a);
      }),
      { numRuns: 100 },
    );
  });
});
