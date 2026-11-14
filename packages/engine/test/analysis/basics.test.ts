import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  GRAPH_VERSION,
  buildGraph,
  bfsFrom,
  hopDistances,
  listCrownJewels,
  listEntryPoints,
  terraformPlanSource,
  type Edge,
  type EdgeKind,
  type Node,
  type NodeType,
  type SecurityGraph,
} from '../../src/index';

const node = (id: string, type: NodeType, sensitivity = 0): Node => ({
  id,
  type,
  subtype: 'test',
  name: id,
  source: { file: 'test.tf', line: 1 },
  tags: {},
  exposure: 0,
  sensitivity,
  findings: [],
});
const edge = (from: string, to: string, kind: EdgeKind = 'network', confidence: Edge['confidence'] = 'certain'): Edge => ({
  from,
  to,
  kind,
  technique: '',
  weight: 1,
  confidence,
  evidence: { file: 'test.tf', line: 1, statement: 's' },
  logged: null,
});
const graph = (nodes: Node[], edges: Edge[]): SecurityGraph => ({ version: GRAPH_VERSION, nodes, edges });

describe('listEntryPoints', () => {
  it('is empty for an internet-only graph', () => {
    expect(listEntryPoints(graph([node('internet', 'internet')], []))).toEqual([]);
  });

  it('lists nodes of any type reached by an internet edge of any kind, once, sorted', () => {
    const g = graph(
      [node('internet', 'internet'), node('identity:b', 'identity'), node('compute:a', 'compute'), node('data:c', 'data'), node('data:d', 'data')],
      [
        edge('internet', 'identity:b', 'assume'),
        edge('internet', 'compute:a', 'network'),
        edge('internet', 'compute:a', 'invoke'),
        edge('internet', 'data:c', 'read'),
        edge('compute:a', 'data:d', 'read'),
      ],
    );
    expect(listEntryPoints(g)).toEqual(['compute:a', 'data:c', 'identity:b']);
  });

  it('counts a conditional internet edge', () => {
    const g = graph([node('internet', 'internet'), node('entry:x', 'entry')], [edge('internet', 'entry:x', 'invoke', 'conditional')]);
    expect(listEntryPoints(g)).toEqual(['entry:x']);
  });
});

describe('listCrownJewels', () => {
  const g = graph(
    [
      node('internet', 'internet'),
      node('data:low', 'data', 0.69),
      node('data:at', 'data', 0.7),
      node('secret:s', 'secret', 0.9),
      node('compute:sensitive', 'compute', 1),
      node('compute:pinned', 'compute', 0),
    ],
    [],
  );

  it('uses the threshold on data and secret nodes only', () => {
    expect(listCrownJewels(g)).toEqual(['data:at', 'secret:s']);
  });

  it('adds pinned nodes of any type and ignores unknown pins', () => {
    expect(listCrownJewels(g, ['compute:pinned', 'data:at', 'data:missing'])).toEqual(['compute:pinned', 'data:at', 'secret:s']);
  });
});

describe('hopDistances', () => {
  const nodes = ['internet', 'a', 'b', 'c', 'd', 'lonely'].map((id) => node(id, id === 'internet' ? 'internet' : 'compute'));

  it('gives internet 0, takes the shortest of two routes and omits unreachable nodes', () => {
    const g = graph(nodes, [
      edge('internet', 'a'),
      edge('a', 'b'),
      edge('b', 'c'),
      edge('a', 'c', 'read', 'conditional'),
      edge('c', 'd'),
    ]);
    const d = hopDistances(g);
    expect(Object.fromEntries(d)).toEqual({ internet: 0, a: 1, b: 2, c: 2, d: 3 });
    expect(d.has('lonely')).toBe(false);
  });

  it('follows edge direction only', () => {
    const g = graph(nodes, [edge('a', 'internet'), edge('b', 'a')]);
    expect(Object.fromEntries(hopDistances(g))).toEqual({ internet: 0 });
  });

  it('accepts another start node and returns an empty map for an unknown one', () => {
    const g = graph(nodes, [edge('internet', 'a'), edge('a', 'b')]);
    expect(Object.fromEntries(hopDistances(g, 'a'))).toEqual({ a: 0, b: 1 });
    expect(hopDistances(g, 'nope').size).toBe(0);
  });

  it('terminates on cycles', () => {
    const g = graph(nodes, [edge('internet', 'a'), edge('a', 'b'), edge('b', 'a'), edge('a', 'a')]);
    expect(Object.fromEntries(hopDistances(g))).toEqual({ internet: 0, a: 1, b: 2 });
  });
});

describe('haunted houses', () => {
  const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;
  const file = (house: string, name: string): string =>
    fileURLToPath(new URL(`../../../../fixtures/haunted-houses/${house}/${name}`, import.meta.url));

  for (const house of HOUSES) {
    it(`${house}: entry points, crown jewels and hop distances match expected.json`, () => {
      const key = JSON.parse(readFileSync(file(house, 'expected.json'), 'utf8')) as {
        entryPoints: { node: string }[];
        crownJewels: string[];
      };
      const loaded = terraformPlanSource.load({ files: [{ name: `${house}/plan.json`, content: readFileSync(file(house, 'plan.json'), 'utf8') }] });
      const { graph: g } = buildGraph(loaded.resources);
      const entries = listEntryPoints(g);
      expect(entries).toEqual(key.entryPoints.map((e) => e.node).sort());
      expect(listCrownJewels(g)).toEqual([...key.crownJewels].sort());
      const hops = hopDistances(g);
      for (const id of entries) expect(hops.get(id)).toBe(1);
      for (const id of key.crownJewels) expect(hops.get(id)).toBeGreaterThan(1);
    });
  }
});

describe('bfsFrom', () => {
  const ids = ['s', 'a', 'b', 'c', 'd', 'e', 'lonely'];
  const nodes = ids.map((id) => node(id, 'compute'));
  const toObject = (m: ReadonlyMap<string, unknown>): Record<string, unknown> => Object.fromEntries([...m].sort());

  it('returns distances equal to hopDistances', () => {
    const g = graph(nodes, [edge('s', 'a'), edge('s', 'b'), edge('a', 'c'), edge('c', 'd')]);
    expect(toObject(bfsFrom(g, 's').distances)).toEqual(toObject(hopDistances(g, 's')));
  });

  it('records the smallest-id predecessor when two predecessors tie', () => {
    // b and a are both at distance 1 and both reach c; b is listed first in the edges on purpose.
    const g = graph(nodes, [edge('s', 'b'), edge('s', 'a'), edge('b', 'c'), edge('a', 'c')]);
    const reach = bfsFrom(g, 's');
    expect(reach.via.get('c')).toBe('a');
    expect(reach.via.get('a')).toBe('s');
    expect(reach.via.has('s')).toBe(false);
  });

  it('cuts at maxHops and reports truncation only when something lies beyond', () => {
    const g = graph(nodes, [edge('s', 'a'), edge('a', 'b'), edge('b', 'c')]);
    const cut = bfsFrom(g, 's', 2);
    expect(toObject(cut.distances)).toEqual({ a: 1, b: 2, s: 0 });
    expect(cut.truncated).toBe(true);
    const exact = bfsFrom(g, 's', 3);
    expect(exact.truncated).toBe(false);
    expect(exact.distances.get('c')).toBe(3);
    expect(bfsFrom(g, 's').truncated).toBe(false);
  });

  it('is not truncated when the node beyond maxHops was already reached', () => {
    const g = graph(nodes, [edge('s', 'a'), edge('s', 'b'), edge('a', 'b')]);
    expect(bfsFrom(g, 's', 1).truncated).toBe(false);
  });

  it('handles a cycle back to the start, parallel edges and edges to missing nodes', () => {
    const g = graph(nodes, [edge('s', 'a'), edge('s', 'a', 'read'), edge('a', 's'), edge('a', 'ghost')]);
    const reach = bfsFrom(g, 's');
    expect(toObject(reach.distances)).toEqual({ a: 1, s: 0 });
    expect(reach.via.has('s')).toBe(false);
  });

  it('returns empty maps for an unknown start', () => {
    const reach = bfsFrom(graph(nodes, []), 'nope');
    expect(reach.distances.size).toBe(0);
    expect(reach.via.size).toBe(0);
    expect(reach.truncated).toBe(false);
  });
});