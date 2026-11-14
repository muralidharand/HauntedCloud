import { describe, expect, it } from 'vitest';
import { GRAPH_VERSION, GraphBuildError, analyzeAttackPaths, annotateFixSet, chokePoints, type AttackPath, type Edge, type EdgeKind, type Node, type NodeType, type SecurityGraph } from '../../src/index';

const node = (id: string, type: NodeType, sensitivity = 0, findings: string[] = []): Node => ({
  id,
  type,
  subtype: 'test',
  name: id,
  source: { file: 'test.tf', line: 1 },
  tags: {},
  exposure: 0,
  sensitivity,
  findings,
});
const edge = (from: string, to: string, kind: EdgeKind = 'network'): Edge => ({
  from,
  to,
  kind,
  technique: 'T0',
  weight: 1,
  confidence: 'certain',
  evidence: { file: 'test.tf', line: 1, statement: `${from} -> ${to}` },
  logged: null,
});
const graph = (nodes: Node[], edges: Edge[]): SecurityGraph => ({ version: GRAPH_VERSION, nodes: [node('internet', 'internet'), ...nodes], edges });
const pathsOf = (g: SecurityGraph): AttackPath[] => analyzeAttackPaths(g).attackPaths;
const idOf = (paths: readonly AttackPath[], sequence: string): string => {
  const found = paths.find((p) => p.nodes.join('>') === sequence);
  if (found === undefined) throw new Error(`no path ${sequence}`);
  return found.id;
};

/**
 * Two paths through a (to j1 and j2) and one through c (to j1):
 *   internet > a > r > j1,  internet > a > r > j2,  internet > c > j1
 */
const G = graph(
  [node('compute:a', 'compute'), node('compute:c', 'compute'), node('identity:r', 'identity'), node('data:j1', 'data', 0.9), node('data:j2', 'data', 0.9)],
  [
    edge('internet', 'compute:a'),
    edge('compute:a', 'identity:r', 'runs-as'),
    edge('identity:r', 'data:j1', 'read'),
    edge('identity:r', 'data:j2', 'read'),
    edge('internet', 'compute:c'),
    edge('compute:c', 'data:j1', 'read'),
  ],
);

describe('chokePoints: edges', () => {
  const paths = pathsOf(G);
  const result = chokePoints(G, paths, { topN: Infinity });

  it('has three paths', () => {
    expect(paths).toHaveLength(3);
    expect(result.totalPaths).toBe(3);
  });

  it('ranks by paths closed, then fix cost, then from>to>kind', () => {
    expect(result.edges.map((e) => `${e.from}>${e.to}>${e.kind}`)).toEqual([
      'internet>compute:a>network', // closes 2, cost 3 (FC-15)
      'compute:a>identity:r>runs-as', // closes 2, cost 4 (FC-1)
      'identity:r>data:j1>read', // closes 1, cost 1 (FC-7)
      'identity:r>data:j2>read', // closes 1, cost 1 (FC-7)
      'compute:c>data:j1>read', // closes 1, cost 3 (FC-15), key before internet>compute:c
      'internet>compute:c>network', // closes 1, cost 3
    ]);
    expect(result.edges.map((e) => [e.closes, e.fixCost, e.rule])).toEqual([
      [2, 3, 'FC-15'],
      [2, 4, 'FC-1'],
      [1, 1, 'FC-7'],
      [1, 1, 'FC-7'],
      [1, 3, 'FC-15'],
      [1, 3, 'FC-15'],
    ]);
  });

  it('lists the paths each edge closes, in path order, with the label and the evidence', () => {
    const first = result.edges[0]!;
    expect(first.closesPaths).toEqual([idOf(paths, 'internet>compute:a>identity:r>data:j1'), idOf(paths, 'internet>compute:a>identity:r>data:j2')].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))));
    expect(first.of).toBe(3);
    expect(first.label).toBe('closes 2 of 3 paths');
    expect(first.evidence.statement).toBe('internet -> compute:a');
    expect(first.edgeIds).toEqual(['internet|network|compute:a']);
    expect(first.kinds).toEqual(['network']);
    expect(first.fix.length).toBeGreaterThan(0);
    expect(first.reason.length).toBeGreaterThan(0);
  });

  it('the first edge closes at least as many paths as any other', () => {
    for (const e of result.edges) expect(result.edges[0]!.closes).toBeGreaterThanOrEqual(e.closes);
  });

  it('only lists steps that a current path uses', () => {
    const extra = graph([...G.nodes.filter((n) => n.id !== 'internet'), node('compute:unused', 'compute')], [...G.edges, edge('compute:a', 'compute:unused')]);
    const listed = chokePoints(extra, pathsOf(extra), { topN: Infinity }).edges.map((e) => e.to);
    expect(listed).not.toContain('compute:unused');
  });

  it('keeps one candidate for parallel edges, with every kind and edge id, costed at the max', () => {
    const g = graph(
      [node('identity:r', 'identity'), node('data:j', 'data', 0.9), node('secret:s', 'secret', 0.9)],
      [edge('internet', 'identity:r', 'assume'), edge('identity:r', 'data:j', 'read'), edge('identity:r', 'data:j', 'write'), edge('identity:r', 'data:j', 'credential')],
    );
    const r = chokePoints(g, pathsOf(g), { topN: Infinity });
    const step = r.edges.find((e) => e.to === 'data:j')!;
    expect(step.kind).toBe('credential'); // primary: lowest (effective weight, kind): credential < read < write
    expect(step.kinds).toEqual(['credential', 'read', 'write']);
    expect(step.edgeIds).toHaveLength(3);
    expect(step.fixCost).toBe(4); // credential = FC-2 = 4 is the max
    expect(step.rule).toBe('FC-2');
    expect(r.edges.filter((e) => e.to === 'data:j')).toHaveLength(1);
  });
});

describe('chokePoints: nodes', () => {
  const paths = pathsOf(G);
  const result = chokePoints(G, paths, { topN: Infinity });

  it('lists a separate node ranking, never `internet` and never a path\'s own jewel', () => {
    expect(result.nodes.map((n) => n.node)).toEqual(['compute:a', 'identity:r', 'compute:c']);
    expect(result.nodes.map((n) => n.closes)).toEqual([2, 2, 1]);
    expect(result.nodes.every((n) => n.node !== 'internet')).toBe(true);
  });

  it('costs a node at the highest cost among its incident steps on the paths it closes', () => {
    const a = result.nodes.find((n) => n.node === 'compute:a')!;
    expect(a).toMatchObject({ fixCost: 4, rule: 'FC-1', type: 'compute', label: 'closes 2 of 3 paths' }); // internet>a (3), a>r runs-as (4)
    const r = result.nodes.find((n) => n.node === 'identity:r')!;
    expect(r.fixCost).toBe(4); // a>r runs-as
  });

  it('a jewel can be a node candidate only for a path that passes through it', () => {
    const g = graph([node('compute:a', 'compute'), node('data:j1', 'data', 0.9), node('data:j2', 'data', 0.9)], [edge('internet', 'compute:a'), edge('compute:a', 'data:j1', 'read'), edge('data:j1', 'data:j2', 'read')]);
    const r = chokePoints(g, pathsOf(g), { topN: Infinity });
    expect(r.totalPaths).toBe(2);
    const j1 = r.nodes.find((n) => n.node === 'data:j1')!;
    expect(j1.closes).toBe(1);
    expect(r.nodes.find((n) => n.node === 'data:j2')).toBeUndefined();
  });
});

describe('chokePoints: options', () => {
  const paths = pathsOf(G);

  it('defaults to the top 5 of each list and a minimum of 1', () => {
    const r = chokePoints(G, paths);
    expect(r.edges).toHaveLength(5);
    expect(r.nodes).toHaveLength(3);
  });

  it('topN limits both lists; topEdges and topNodes override it', () => {
    expect(chokePoints(G, paths, { topN: 2 })).toMatchObject({ edges: expect.any(Array) });
    expect(chokePoints(G, paths, { topN: 2 }).edges).toHaveLength(2);
    expect(chokePoints(G, paths, { topN: 2 }).nodes).toHaveLength(2);
    const mixed = chokePoints(G, paths, { topN: 2, topEdges: Infinity, topNodes: 1 });
    expect(mixed.edges).toHaveLength(6);
    expect(mixed.nodes).toHaveLength(1);
  });

  it('minCloses drops candidates that close fewer paths', () => {
    const r = chokePoints(G, paths, { topN: Infinity, minCloses: 2 });
    expect(r.edges.map((e) => e.closes)).toEqual([2, 2]);
    expect(r.nodes.map((n) => n.node)).toEqual(['compute:a', 'identity:r']);
    expect(r.totalPaths).toBe(3);
  });

  it('rejects invalid options', () => {
    for (const bad of [{ topN: 0 }, { topN: 1.5 }, { topEdges: -1 }, { topNodes: Number.NaN }, { minCloses: 0 }, { minCloses: Infinity }]) {
      expect(() => chokePoints(G, paths, bad)).toThrowError(GraphBuildError);
    }
  });

  it('gives empty lists and totalPaths 0 when there are no paths', () => {
    expect(chokePoints(G, [])).toEqual({ edges: [], nodes: [], totalPaths: 0 });
  });

  it('is deterministic under reordering of the graph', () => {
    const shuffled = { ...G, nodes: [...G.nodes].reverse(), edges: [...G.edges].reverse() };
    expect(chokePoints(shuffled, pathsOf(shuffled), { topN: Infinity })).toEqual(chokePoints(G, paths, { topN: Infinity }));
  });
});

describe('annotateFixSet', () => {
  it('fills closesPaths, closes, of and label from the listed paths', () => {
    const paths = pathsOf(G);
    const [step] = chokePoints(G, paths, { topN: Infinity }).edges;
    const annotated = annotateFixSet({ steps: [{ ...step!, closesPaths: [], closes: 0, of: 0, label: 'closes 0 of 0 paths' }], cost: step!.fixCost, flow: step!.fixCost, removesRequiredAccess: false }, paths);
    expect(annotated.steps[0]).toMatchObject({ closes: 2, of: 3, label: 'closes 2 of 3 paths' });
    expect(annotated.steps[0]!.closesPaths).toEqual(step!.closesPaths);
    expect(annotated.cost).toBe(step!.fixCost);
  });
});
