import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CROWN_JEWEL_THRESHOLD,
  GRAPH_VERSION,
  NODE_TYPES,
  EDGE_KINDS,
  hopDistances,
  listCrownJewels,
  listEntryPoints,
  type Edge,
  type Node,
  type SecurityGraph,
} from '../../src/index';

const OTHER_TYPES = NODE_TYPES.filter((t) => t !== 'internet');

/** A random graph: `internet` plus n other nodes, random edges (cycles, self loops, parallel edges allowed). */
const graphArb: fc.Arbitrary<{ graph: SecurityGraph; pins: string[] }> = fc
  .integer({ min: 0, max: 12 })
  .chain((n) => {
    const ids = ['internet', ...Array.from({ length: n }, (_, i) => `n${i}`)];
    const nodeArb = (id: string): fc.Arbitrary<Node> =>
      id === 'internet'
        ? fc.constant<Node>({ id, type: 'internet', subtype: 'internet', name: id, source: { file: '', line: 0 }, tags: {}, exposure: 1, sensitivity: 0, findings: [] })
        : fc
            .record({ type: fc.constantFrom(...OTHER_TYPES), sensitivity: fc.constantFrom(0, 0.5, 0.69, 0.7, 0.9, 1) })
            .map(({ type, sensitivity }) => ({ id, type, subtype: 'x', name: id, source: { file: '', line: 0 }, tags: {}, exposure: 0, sensitivity, findings: [] }));
    const edgeArb: fc.Arbitrary<Edge> = fc
      .record({
        from: fc.constantFrom(...ids),
        to: fc.constantFrom(...ids),
        kind: fc.constantFrom(...EDGE_KINDS),
        confidence: fc.constantFrom('certain' as const, 'conditional' as const),
      })
      .map((e) => ({ ...e, technique: '', weight: 1, evidence: { file: '', line: 0, statement: '' }, logged: null }));
    return fc.record({
      nodes: fc.tuple(...ids.map(nodeArb)),
      edges: fc.array(edgeArb, { maxLength: 30 }),
      pins: fc.array(fc.constantFrom(...ids, 'missing'), { maxLength: 4 }),
    });
  })
  .map(({ nodes, edges, pins }) => ({ graph: { version: GRAPH_VERSION, nodes, edges }, pins }));

const sorted = (list: readonly string[]): boolean => list.every((v, i) => i === 0 || (list[i - 1] as string) < v);

describe('basics: properties', () => {
  it('entry points are exactly the nodes with an incoming internet edge', () => {
    fc.assert(
      fc.property(graphArb, ({ graph }) => {
        const entries = listEntryPoints(graph);
        const expected = new Set(graph.edges.filter((e) => e.from === 'internet' && e.to !== 'internet').map((e) => e.to));
        expect(new Set(entries)).toEqual(expected);
        expect(sorted(entries)).toBe(true);
      }),
    );
  });

  it('internet has distance 0 and every other distance is a BFS distance', () => {
    fc.assert(
      fc.property(graphArb, ({ graph }) => {
        const d = hopDistances(graph);
        expect(d.get('internet')).toBe(0);
        for (const [id, dist] of d) {
          if (id === 'internet') continue;
          expect(dist).toBeGreaterThanOrEqual(1);
          // an in-edge from a node one hop closer exists
          expect(graph.edges.some((e) => e.to === id && d.get(e.from) === dist - 1)).toBe(true);
        }
        // no edge from a reached node shortcuts: distance(to) <= distance(from) + 1
        for (const e of graph.edges) {
          const from = d.get(e.from);
          if (from === undefined) continue;
          const to = d.get(e.to);
          expect(to).toBeDefined();
          expect(to as number).toBeLessThanOrEqual(from + 1);
        }
      }),
    );
  });

  it('a node has a distance if and only if it is reachable from internet', () => {
    fc.assert(
      fc.property(graphArb, ({ graph }) => {
        const reach = new Set<string>(['internet']);
        for (let changed = true; changed; ) {
          changed = false;
          for (const e of graph.edges) {
            if (reach.has(e.from) && !reach.has(e.to)) {
              reach.add(e.to);
              changed = true;
            }
          }
        }
        expect(new Set(hopDistances(graph).keys())).toEqual(reach);
      }),
    );
  });

  it('crown jewels follow the rule exactly', () => {
    fc.assert(
      fc.property(graphArb, ({ graph, pins }) => {
        const jewels = listCrownJewels(graph, pins);
        const expected = new Set<string>();
        for (const n of graph.nodes) {
          if ((n.type === 'data' || n.type === 'secret') && n.sensitivity >= CROWN_JEWEL_THRESHOLD) expected.add(n.id);
          if (pins.includes(n.id)) expected.add(n.id);
        }
        expect(new Set(jewels)).toEqual(expected);
        expect(jewels.length).toBe(expected.size);
        expect(sorted(jewels)).toBe(true);
      }),
    );
  });

  it('results do not depend on the order of nodes and edges', () => {
    fc.assert(
      fc.property(graphArb, fc.nat(), ({ graph, pins }, seed) => {
        const rotate = <T,>(list: T[]): T[] => (list.length === 0 ? list : [...list.slice(seed % list.length), ...list.slice(0, seed % list.length)].reverse());
        const shuffled: SecurityGraph = { ...graph, nodes: rotate(graph.nodes), edges: rotate(graph.edges) };
        expect(listEntryPoints(shuffled)).toEqual(listEntryPoints(graph));
        expect(listCrownJewels(shuffled, pins)).toEqual(listCrownJewels(graph, pins));
        expect(new Map([...hopDistances(shuffled)].sort())).toEqual(new Map([...hopDistances(graph)].sort()));
      }),
    );
  });
});
