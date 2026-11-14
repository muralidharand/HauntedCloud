import { describe, expect, it } from 'vitest';
import { GRAPH_VERSION, GraphBuildError, blastRadius, isLeakSubject, leakSimulation, type Edge, type EdgeKind, type Node, type NodeType, type SecurityGraph } from '../../src/index';
import { scanHouse } from '../../scripts/house-answers';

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

const NODES = [
  node('internet', 'internet'),
  node('compute:web', 'compute'),
  node('identity:role', 'identity'),
  node('identity:admin', 'identity'),
  node('data:bucket', 'data', 0.9),
  node('secret:key', 'secret', 0.9),
  node('data:logs', 'data', 0.2),
  node('compute:lonely', 'compute'),
];

describe('blastRadius', () => {
  const g = graph(NODES, [
    edge('internet', 'compute:web'),
    edge('compute:web', 'identity:role', 'runs-as'),
    edge('identity:role', 'data:bucket', 'read'),
    edge('identity:role', 'identity:admin', 'assume', 'conditional'),
    edge('identity:admin', 'secret:key', 'read'),
    edge('identity:admin', 'data:logs', 'read'),
  ]);

  it('lists reached nodes with hops, sensitivity and the predecessor, sorted by hops then id', () => {
    const r = blastRadius(g, 'compute:web');
    expect(r.start).toBe('compute:web');
    expect(r.nodes.map((n) => [n.node, n.hops, n.via])).toEqual([
      ['identity:role', 1, 'compute:web'],
      ['data:bucket', 2, 'identity:role'],
      ['identity:admin', 2, 'identity:role'],
      ['data:logs', 3, 'identity:admin'],
      ['secret:key', 3, 'identity:admin'],
    ]);
    expect(r.nodes[1]).toMatchObject({ type: 'data', sensitivity: 0.9 });
    expect(r.totalSensitivity).toBe(2.0);
    expect(r.crownJewels).toEqual(['data:bucket', 'secret:key']);
    expect(r.maxHops).toBeNull();
    expect(r.truncated).toBe(false);
  });

  it('includes conditional edges and every edge kind', () => {
    expect(blastRadius(g, 'identity:role').nodes.map((n) => n.node)).toContain('identity:admin');
  });

  it('never lists the start node, even when a cycle leads back to it', () => {
    const cyc = graph(NODES, [edge('compute:web', 'identity:role', 'runs-as'), edge('identity:role', 'compute:web', 'invoke'), edge('identity:role', 'data:bucket', 'read')]);
    const r = blastRadius(cyc, 'compute:web');
    expect(r.nodes.map((n) => n.node)).toEqual(['identity:role', 'data:bucket']);
    expect(r.totalSensitivity).toBe(0.9);
  });

  it('cuts at maxHops and says so', () => {
    const r = blastRadius(g, 'compute:web', { maxHops: 2 });
    expect(r.nodes.map((n) => n.node)).toEqual(['identity:role', 'data:bucket', 'identity:admin']);
    expect(r.maxHops).toBe(2);
    expect(r.truncated).toBe(true);
    expect(r.crownJewels).toEqual(['data:bucket']);
    const full = blastRadius(g, 'compute:web', { maxHops: 3 });
    expect(full.truncated).toBe(false);
    expect(full.nodes).toHaveLength(5);
  });

  it('parallel edges do not change the radius', () => {
    const dup = graph(NODES, [edge('compute:web', 'data:bucket', 'read'), edge('compute:web', 'data:bucket', 'write')]);
    expect(blastRadius(dup, 'compute:web').nodes).toHaveLength(1);
  });

  it('gives an empty radius for a node with no outgoing edges', () => {
    const r = blastRadius(g, 'compute:lonely');
    expect(r).toMatchObject({ nodes: [], totalSensitivity: 0, crownJewels: [], truncated: false });
  });

  it('accepts internet as the start', () => {
    expect(blastRadius(g, 'internet').nodes).toHaveLength(6);
  });

  it('counts pinned nodes as crown jewels when pins are passed', () => {
    expect(blastRadius(g, 'compute:web', { pins: ['identity:admin'] }).crownJewels).toEqual(['data:bucket', 'identity:admin', 'secret:key']);
    expect(blastRadius(g, 'compute:web', { pins: ['compute:lonely'] }).crownJewels).toEqual(['data:bucket', 'secret:key']);
  });

  it('throws INVALID_RESOURCE for an unknown node, naming it', () => {
    expect(() => blastRadius(g, 'nope')).toThrowError(GraphBuildError);
    expect(() => blastRadius(g, 'nope')).toThrow(/nope/);
    try {
      blastRadius(g, 'nope');
    } catch (e) {
      expect((e as GraphBuildError).code).toBe('INVALID_RESOURCE');
    }
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects maxHops = %s', (maxHops) => {
    expect(() => blastRadius(g, 'compute:web', { maxHops })).toThrowError(GraphBuildError);
  });

  it('does not mutate the graph and is deterministic under reordering', () => {
    const before = JSON.stringify(g);
    const a = blastRadius(g, 'compute:web');
    expect(JSON.stringify(g)).toBe(before);
    const shuffled = graph([...g.nodes].reverse(), [...g.edges].reverse());
    expect(blastRadius(shuffled, 'compute:web')).toEqual(a);
  });

  it('sums sensitivity without float noise', () => {
    const sens = graph(
      [node('internet', 'internet'), node('compute:a', 'compute'), node('data:x', 'data', 0.1), node('data:y', 'data', 0.2), node('data:z', 'data', 0.3)],
      [edge('compute:a', 'data:x', 'read'), edge('compute:a', 'data:y', 'read'), edge('compute:a', 'data:z', 'read')],
    );
    expect(blastRadius(sens, 'compute:a').totalSensitivity).toBe(0.6);
  });
});

describe('isLeakSubject and leakSimulation', () => {
  const g = graph(
    [
      node('internet', 'internet'),
      node('compute:holder', 'compute'),
      node('identity:role', 'identity'),
      node('secret:key', 'secret', 0.9),
      node('data:bucket', 'data', 0.9),
      node('data:db', 'data', 0.9),
    ],
    [
      edge('internet', 'compute:holder'),
      edge('compute:holder', 'identity:role', 'runs-as'),
      edge('identity:role', 'secret:key', 'read'),
      edge('secret:key', 'data:db', 'credential'),
      edge('identity:role', 'data:bucket', 'read'),
      edge('compute:holder', 'data:bucket', 'credential'),
    ],
  );

  it('accepts identity, secret and any node with an outgoing credential edge', () => {
    expect(isLeakSubject(g, 'identity:role')).toBe(true);
    expect(isLeakSubject(g, 'secret:key')).toBe(true);
    expect(isLeakSubject(g, 'compute:holder')).toBe(true);
  });

  it('rejects other nodes and unknown ids', () => {
    expect(isLeakSubject(g, 'data:bucket')).toBe(false);
    expect(isLeakSubject(g, 'internet')).toBe(false);
    expect(isLeakSubject(g, 'nope')).toBe(false);
  });

  it('refuses a data store with a message naming the id and its type', () => {
    expect(() => leakSimulation(g, 'data:bucket')).toThrowError(GraphBuildError);
    expect(() => leakSimulation(g, 'data:bucket')).toThrow(/data:bucket.*type data/);
    expect(() => leakSimulation(g, 'nope')).toThrow(/nope/);
  });

  it('has exactly the radius of blastRadius plus the leak context', () => {
    const leak = leakSimulation(g, 'identity:role');
    const { subject, reachableFromInternet, internetHops, onAttackPaths, ...radius } = leak;
    expect(radius).toEqual(blastRadius(g, 'identity:role'));
    expect(subject).toEqual({ id: 'identity:role', type: 'identity' });
    expect(reachableFromInternet).toBe(true);
    expect(internetHops).toBe(2);
    expect(onAttackPaths).toEqual([]);
  });

  it('reports a subject the internet cannot reach', () => {
    const cut = graph(g.nodes, g.edges.filter((e) => e.from !== 'internet'));
    const leak = leakSimulation(cut, 'identity:role');
    expect(leak.reachableFromInternet).toBe(false);
    expect(leak.internetHops).toBeNull();
    expect(leak.crownJewels).toEqual(['data:bucket', 'data:db', 'secret:key']);
  });

  it('passes maxHops through', () => {
    const leak = leakSimulation(g, 'identity:role', [], { maxHops: 1 });
    expect(leak.nodes.map((n) => n.node)).toEqual(['data:bucket', 'secret:key']);
    expect(leak.truncated).toBe(true);
  });
});

describe('the Asylum', () => {
  const result = scanHouse('asylum');
  const ADMIN = 'identity:aws_iam_role.admin';

  it('the admin role reaches the secret and the database', () => {
    const radius = blastRadius(result.graph, ADMIN, { pins: result.crownJewelPins });
    const reached = radius.nodes.map((n) => n.node);
    expect(reached).toContain('secret:aws_secretsmanager_secret.db_password');
    expect(reached).toContain('data:aws_db_instance.customers');
    expect(radius.crownJewels).toEqual(expect.arrayContaining(['secret:aws_secretsmanager_secret.db_password', 'data:aws_db_instance.customers']));
  });

  it('leaking the admin role: reachable from the internet and on both attack paths', () => {
    const leak = leakSimulation(result.graph, ADMIN, result.attackPaths, { pins: result.crownJewelPins });
    expect(leak.reachableFromInternet).toBe(true);
    expect(leak.onAttackPaths).toEqual(result.attackPaths.filter((p) => p.nodes.includes(ADMIN)).map((p) => p.id));
    expect(leak.onAttackPaths.length).toBe(result.attackPaths.length);
  });
});
