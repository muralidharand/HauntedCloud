import { describe, expect, it } from 'vitest';
import { GRAPH_VERSION, minimalFixSet, type Edge, type EdgeKind, type Node, type NodeType, type SecurityGraph } from '../../src/index';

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
const edge = (from: string, to: string, kind: EdgeKind): Edge => ({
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
const keys = (g: SecurityGraph, pins: string[] = []): string[] => minimalFixSet(g, { pins }).steps.map((s) => `${s.from}>${s.to}>${s.kind}`);

// Costs used below (security-rules.md rubric): pass-role = 1 (FC-6), read from a plain identity = 1 (FC-7),
// internet assume = 1 (FC-3), public read from the internet = 2 (FC-12), network from the internet with no
// port finding and any compute->data edge = 3 (FC-15), runs-as = 4 (FC-1), credential = 4 (FC-2).

describe('minimalFixSet', () => {
  it('a chain: the cheapest step is the cut', () => {
    const g = graph(
      [node('compute:a', 'compute'), node('identity:r', 'identity'), node('data:j', 'data', 0.9)],
      [edge('internet', 'compute:a', 'network'), edge('compute:a', 'identity:r', 'runs-as'), edge('identity:r', 'data:j', 'read')],
    );
    const result = minimalFixSet(g);
    expect(keys(g)).toEqual(['identity:r>data:j>read']);
    expect(result).toMatchObject({ cost: 1, flow: 1 });
    expect(result.steps[0]).toMatchObject({ fixCost: 1, rule: 'FC-7', kinds: ['read'], closesPaths: [], of: 0 });
  });

  it('two disjoint families need one step each; a cost tie goes to the smallest key', () => {
    const g = graph(
      [node('compute:x', 'compute'), node('compute:y', 'compute'), node('data:j1', 'data', 0.9), node('data:j2', 'data', 0.9)],
      [edge('internet', 'compute:x', 'network'), edge('compute:x', 'data:j1', 'read'), edge('internet', 'compute:y', 'network'), edge('compute:y', 'data:j2', 'read')],
    );
    // every step costs 3 (FC-15); per family `compute:*>data:*` sorts before `internet>compute:*`
    expect(keys(g)).toEqual(['compute:x>data:j1>read', 'compute:y>data:j2>read']);
    expect(minimalFixSet(g)).toMatchObject({ cost: 6, flow: 6 });
  });

  it('lowest total cost wins over fewest steps', () => {
    // single steps cost 3 (internet>h) and 4 (h>r); the two reads cost 1 + 1 = 2
    const g = graph(
      [node('compute:h', 'compute'), node('identity:r', 'identity'), node('data:j1', 'data', 0.9), node('data:j2', 'data', 0.9)],
      [edge('internet', 'compute:h', 'network'), edge('compute:h', 'identity:r', 'runs-as'), edge('identity:r', 'data:j1', 'read'), edge('identity:r', 'data:j2', 'read')],
    );
    expect(keys(g)).toEqual(['identity:r>data:j1>read', 'identity:r>data:j2>read']);
    expect(minimalFixSet(g)).toMatchObject({ cost: 2, flow: 2 });
  });

  it('equal cost: the cut with fewer steps wins', () => {
    // {internet>pub} costs 2 with one step; {pub>j1, pub>j2} costs 1 + 1 with two
    const g = graph(
      [node('data:pub', 'data'), node('data:j1', 'data', 0.9), node('data:j2', 'data', 0.9)],
      [edge('internet', 'data:pub', 'read'), edge('data:pub', 'data:j1', 'pass-role'), edge('data:pub', 'data:j2', 'pass-role')],
    );
    expect(keys(g)).toEqual(['internet>data:pub>read']);
    expect(minimalFixSet(g)).toMatchObject({ cost: 2 });
  });

  it('equal cost and equal step count: the smallest sorted key list wins', () => {
    const g = graph([node('compute:a', 'compute'), node('data:j', 'data', 0.9)], [edge('internet', 'compute:a', 'pass-role'), edge('compute:a', 'data:j', 'pass-role')]);
    expect(keys(g)).toEqual(['compute:a>data:j>pass-role']);

    const two = graph(
      [node('compute:a', 'compute'), node('compute:b', 'compute'), node('data:j1', 'data', 0.9), node('data:j2', 'data', 0.9)],
      [edge('internet', 'compute:a', 'pass-role'), edge('compute:a', 'data:j1', 'pass-role'), edge('internet', 'compute:b', 'pass-role'), edge('compute:b', 'data:j2', 'pass-role')],
    );
    expect(keys(two)).toEqual(['compute:a>data:j1>pass-role', 'compute:b>data:j2>pass-role']);
  });

  it('a jewel that is itself an entry point puts its internet step in the cut', () => {
    const g = graph(
      [node('data:j', 'data', 0.9), node('compute:x', 'compute')],
      [edge('internet', 'data:j', 'read'), edge('internet', 'compute:x', 'network'), edge('compute:x', 'data:j', 'read')],
    );
    expect(keys(g)).toContain('internet>data:j>read');
    expect(minimalFixSet(g).cost).toBe(2 + 3); // public read = 2, plus the cheaper of the two steps on the other route (3)
  });

  it('a jewel reachable only through another jewel is cut at the first one', () => {
    const g = graph([node('data:j1', 'data', 0.9), node('data:j2', 'data', 0.9)], [edge('internet', 'data:j1', 'read'), edge('data:j1', 'data:j2', 'read')]);
    expect(keys(g)).toEqual(['internet>data:j1>read']);
    expect(minimalFixSet(g).cost).toBe(2);
  });

  it('parallel edges are one step costed at the max of their kinds', () => {
    const base = [node('identity:r', 'identity'), node('data:j', 'data', 0.9)];
    const plain = graph(base, [edge('internet', 'identity:r', 'assume'), edge('identity:r', 'data:j', 'read')]);
    // both steps cost 1: tie, smallest key wins
    expect(keys(plain)).toEqual(['identity:r>data:j>read']);
    // a parallel credential edge raises that step to 4, so the cheap step into the role is cut instead
    const parallel = graph(base, [edge('internet', 'identity:r', 'assume'), edge('identity:r', 'data:j', 'read'), edge('identity:r', 'data:j', 'credential')]);
    expect(keys(parallel)).toEqual(['internet>identity:r>assume']);
    expect(minimalFixSet(parallel).cost).toBe(1);
  });

  describe('required access', () => {
    // Two cheap reads (1 + 1) beat the single step into the workload (3), unless the reads are required.
    const nodes = [node('compute:h', 'compute'), node('identity:r', 'identity'), node('data:j1', 'data', 0.9), node('data:j2', 'data', 0.9)];
    const edges = [edge('internet', 'compute:h', 'network'), edge('compute:h', 'identity:r', 'runs-as'), edge('identity:r', 'data:j1', 'read'), edge('identity:r', 'data:j2', 'read')];
    const g = graph(nodes, edges);
    const needs = (to: string) => ({ from: 'identity:r', to, kind: 'read' as const });

    it('without required access the cheap reads are cut', () => {
      expect(keys(g)).toEqual(['identity:r>data:j1>read', 'identity:r>data:j2>read']);
      expect(minimalFixSet(g).removesRequiredAccess).toBe(false);
    });

    it('a step holding a required edge is never cut: the next cheapest cut is used', () => {
      const result = minimalFixSet(g, { requiredAccess: [needs('data:j1'), needs('data:j2')] });
      expect(result.steps.map((s) => `${s.from}>${s.to}>${s.kind}`)).toEqual(['internet>compute:h>network']);
      expect(result).toMatchObject({ cost: 3, flow: 3, removesRequiredAccess: false });
    });

    it('requiring only one of the reads keeps the other cuttable', () => {
      const result = minimalFixSet(g, { requiredAccess: [needs('data:j1')] });
      // cut options now: internet>h (3) alone, or the unrequired read plus ... no: j1 must still be cut off, so the single step wins
      expect(result.steps.map((s) => `${s.from}>${s.to}>${s.kind}`)).toEqual(['internet>compute:h>network']);
      expect(result.removesRequiredAccess).toBe(false);
    });

    it('a required edge protects its whole step, including parallel kinds', () => {
      const parallel = graph(nodes, [...edges, edge('compute:h', 'identity:r', 'invoke')]);
      const result = minimalFixSet(parallel, { requiredAccess: [{ from: 'compute:h', to: 'identity:r', kind: 'invoke' }, needs('data:j1'), needs('data:j2')] });
      expect(result.steps.map((s) => `${s.from}>${s.to}`)).toEqual(['internet>compute:h']);
    });

    it('when every cut removes required access, the cheapest cut is returned and flagged', () => {
      const everything = [{ from: 'internet', to: 'compute:h', kind: 'network' as const }, { from: 'compute:h', to: 'identity:r', kind: 'runs-as' as const }, needs('data:j1'), needs('data:j2')];
      const result = minimalFixSet(g, { requiredAccess: everything });
      expect(result.removesRequiredAccess).toBe(true);
      expect(result.steps.map((s) => `${s.from}>${s.to}>${s.kind}`)).toEqual(['identity:r>data:j1>read', 'identity:r>data:j2>read']);
      expect(result.cost).toBe(2);
    });

    it('ignores required access that is not an edge of the graph', () => {
      expect(minimalFixSet(g, { requiredAccess: [{ from: 'compute:h', to: 'data:j1', kind: 'read' }] })).toEqual(minimalFixSet(g));
    });
  });

  it('cycles do not matter', () => {
    const g = graph(
      [node('identity:a', 'identity'), node('identity:b', 'identity'), node('data:j', 'data', 0.9)],
      [edge('internet', 'identity:a', 'assume'), edge('identity:a', 'identity:b', 'assume'), edge('identity:b', 'identity:a', 'assume'), edge('identity:b', 'data:j', 'read')],
    );
    expect(keys(g)).toEqual(['identity:b>data:j>read']);
  });

  it('pins make any node a jewel', () => {
    const g = graph([node('compute:a', 'compute'), node('compute:pinned', 'compute')], [edge('internet', 'compute:a', 'pass-role'), edge('compute:a', 'compute:pinned', 'pass-role')]);
    expect(keys(g)).toEqual([]);
    expect(keys(g, ['compute:pinned'])).toEqual(['compute:a>compute:pinned>pass-role']);
  });

  it('is empty when no jewel is reachable, there are no jewels, or there is no internet node', () => {
    const unreachable = graph([node('compute:a', 'compute'), node('data:j', 'data', 0.9)], [edge('internet', 'compute:a', 'network')]);
    expect(minimalFixSet(unreachable)).toEqual({ steps: [], cost: 0, flow: 0, removesRequiredAccess: false });
    const noJewel = graph([node('compute:a', 'compute')], [edge('internet', 'compute:a', 'network')]);
    expect(minimalFixSet(noJewel)).toEqual({ steps: [], cost: 0, flow: 0, removesRequiredAccess: false });
    const noInternet: SecurityGraph = { version: GRAPH_VERSION, nodes: [node('data:j', 'data', 0.9)], edges: [] };
    expect(minimalFixSet(noInternet)).toEqual({ steps: [], cost: 0, flow: 0, removesRequiredAccess: false });
  });

  it('ignores a pin on internet itself', () => {
    const g = graph([node('compute:a', 'compute')], [edge('internet', 'compute:a', 'network')]);
    expect(minimalFixSet(g, { pins: ['internet'] })).toEqual({ steps: [], cost: 0, flow: 0, removesRequiredAccess: false });
  });

  it('does not mutate the graph and is deterministic under reordering', () => {
    const g = graph(
      [node('compute:a', 'compute'), node('compute:b', 'compute'), node('data:j1', 'data', 0.9), node('data:j2', 'data', 0.9)],
      [edge('internet', 'compute:a', 'pass-role'), edge('compute:a', 'data:j1', 'pass-role'), edge('internet', 'compute:b', 'pass-role'), edge('compute:b', 'data:j2', 'pass-role')],
    );
    const before = JSON.stringify(g);
    const result = minimalFixSet(g);
    expect(JSON.stringify(g)).toBe(before);
    expect(minimalFixSet({ ...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse() })).toEqual(result);
  });
});
