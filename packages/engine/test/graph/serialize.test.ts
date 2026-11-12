import { describe, expect, it } from 'vitest';
import {
  GraphParseError,
  buildExampleGraph,
  deserializeGraph,
  fromGraphology,
  serializeGraph,
  toGraphology,
} from '../../src/index';

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as GraphParseError).code;
  }
  return 'NO_ERROR';
}

const { graph } = buildExampleGraph();

describe('serializeGraph / deserializeGraph', () => {
  it('round-trips losslessly and re-serializes byte-identically', () => {
    const json = serializeGraph(graph);
    const back = deserializeGraph(json);
    expect(back).toEqual(graph);
    expect(serializeGraph(back)).toBe(json);
  });
  it('writes a fixed key order, 2-space indent and a trailing newline', () => {
    const json = serializeGraph(graph);
    expect(json.startsWith('{\n  "version": 1,\n  "nodes": [')).toBe(true);
    expect(json.endsWith('}\n')).toBe(true);
    expect(Object.keys(JSON.parse(json).edges[0])).toEqual(['from', 'to', 'kind', 'technique', 'weight', 'confidence', 'evidence', 'logged']);
    expect(Object.keys(JSON.parse(json).nodes[0])).toEqual(['id', 'type', 'subtype', 'name', 'source', 'tags', 'exposure', 'sensitivity', 'findings']);
  });
  it('normalizes unsorted input', () => {
    const shuffled = { ...graph, nodes: [...graph.nodes].reverse(), edges: [...graph.edges].reverse() };
    expect(serializeGraph(shuffled)).toBe(serializeGraph(graph));
    expect(deserializeGraph(JSON.stringify(shuffled))).toEqual(graph);
  });
  it('rejects malformed JSON', () => {
    expect(codeOf(() => deserializeGraph('{nope'))).toBe('INVALID_JSON');
  });
  it('rejects schema violations and includes the failing path', () => {
    const bad = JSON.parse(serializeGraph(graph));
    bad.edges[1].weight = 0;
    expect(codeOf(() => deserializeGraph(JSON.stringify(bad)))).toBe('SCHEMA');
    expect(() => deserializeGraph(JSON.stringify(bad))).toThrowError(/edges\.1\.weight/);
  });
  it('rejects an unsupported version, naming it', () => {
    const bad = { ...graph, version: 7 };
    expect(codeOf(() => deserializeGraph(JSON.stringify(bad)))).toBe('UNSUPPORTED_VERSION');
    expect(() => deserializeGraph(JSON.stringify(bad))).toThrowError(/7/);
  });
  it('rejects a dangling edge', () => {
    const bad = { ...graph, edges: [...graph.edges, { ...graph.edges[0]!, to: 'ghost' }] };
    expect(codeOf(() => deserializeGraph(JSON.stringify(bad)))).toBe('DANGLING_EDGE');
    expect(() => deserializeGraph(JSON.stringify(bad))).toThrowError(/ghost/);
  });
  it('rejects duplicate nodes and duplicate edges', () => {
    const dupNode = { ...graph, nodes: [...graph.nodes, graph.nodes[0]!] };
    expect(codeOf(() => deserializeGraph(JSON.stringify(dupNode)))).toBe('DUPLICATE_NODE');
    const dupEdge = { ...graph, edges: [...graph.edges, graph.edges[0]!] };
    expect(codeOf(() => deserializeGraph(JSON.stringify(dupEdge)))).toBe('SCHEMA');
  });
});

describe('graphology conversion', () => {
  it('round-trips through graphology', () => {
    expect(fromGraphology(toGraphology(graph))).toEqual(graph);
  });
  it('inserts nodes in sorted order', () => {
    expect(toGraphology(graph).nodes()).toEqual(graph.nodes.map((n) => n.id));
  });
});

describe('edge confidence in JSON', () => {
  it('always writes confidence and round-trips conditional edges', () => {
    const conditional = {
      ...graph,
      edges: graph.edges.map((e, i) => (i === 0 ? { ...e, confidence: 'conditional' as const } : e)),
    };
    const json = serializeGraph(conditional);
    const parsed = JSON.parse(json) as { edges: Array<{ confidence: string }> };
    expect(parsed.edges.every((e) => e.confidence === 'certain' || e.confidence === 'conditional')).toBe(true);
    expect(parsed.edges.filter((e) => e.confidence === 'conditional')).toHaveLength(1);
    const back = deserializeGraph(json);
    expect(back).toEqual(conditional);
    expect(serializeGraph(back)).toBe(json);
    expect(back.edges.filter((e) => e.confidence === 'conditional')).toHaveLength(1);
  });
  it('reads JSON written before the field existed as certain', () => {
    const legacy = JSON.parse(serializeGraph(graph)) as { edges: Array<Record<string, unknown>> };
    for (const e of legacy.edges) delete e.confidence;
    const back = deserializeGraph(JSON.stringify(legacy));
    expect(back.edges.every((e) => e.confidence === 'certain')).toBe(true);
    expect(back).toEqual(graph);
  });
  it('rejects an invalid confidence value with the path', () => {
    const bad = JSON.parse(serializeGraph(graph)) as { edges: Array<Record<string, unknown>> };
    bad.edges[0]!.confidence = 'maybe';
    expect(() => deserializeGraph(JSON.stringify(bad))).toThrow(/edges\.0\.confidence/);
  });
});
