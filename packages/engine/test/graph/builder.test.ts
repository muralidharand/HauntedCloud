import { describe, expect, it } from 'vitest';
import { GraphBuildError, GraphBuilder, buildGraph, readEdge, networkEdge, writeEdge, type NormalizedResource } from '../../src/index';
import { ev, res } from '../helpers';

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as GraphBuildError).code;
  }
  return 'NO_ERROR';
}

describe('GraphBuilder basics', () => {
  it('empty input gives only the internet node', () => {
    const { graph, g } = buildGraph([]);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]).toMatchObject({ id: 'internet', type: 'internet', exposure: 1, sensitivity: 0, tags: {}, findings: [] });
    expect(graph.edges).toEqual([]);
    expect(g.order).toBe(1);
  });

  it('applies defaults and normalizes tags and findings', () => {
    const { graph } = buildGraph([res('a', { tags: { z: '1', a: '2' }, findings: ['b', 'a', 'b'] })]);
    const node = graph.nodes.find((n) => n.id === 'compute:a')!;
    expect(node.exposure).toBe(0);
    expect(node.sensitivity).toBe(0);
    expect(Object.keys(node.tags)).toEqual(['a', 'z']);
    expect(node.findings).toEqual(['a', 'b']);
  });

  it('creates edges with defaults for technique, weight and logged', () => {
    const { graph } = buildGraph([res('a', { relationships: [readEdge('b', ev(3, 's'))] }), res('b', { type: 'data' })]);
    expect(graph.edges).toEqual([
      { from: 'compute:a', to: 'data:b', kind: 'read', technique: 'T1530', weight: 1, confidence: 'certain', evidence: ev(3, 's'), logged: null },
    ]);
  });

  it('mirrors nodes and edges into graphology', () => {
    const { graph, g } = buildGraph([res('a', { relationships: [readEdge('b', ev())] }), res('b', { type: 'data' })]);
    expect(g.order).toBe(graph.nodes.length);
    expect(g.size).toBe(graph.edges.length);
    expect(g.hasEdge('compute:a|read|data:b')).toBe(true);
    expect(g.type).toBe('directed');
    expect(g.multi).toBe(true);
  });

  it('keeps several kinds between the same two nodes', () => {
    const { graph } = buildGraph([
      res('a', { relationships: [readEdge('b', ev()), writeEdge('b', ev())] }),
      res('b', { type: 'data' }),
    ]);
    expect(graph.edges.map((e) => e.kind)).toEqual(['read', 'write']);
  });

  it('merges duplicate (from,to,kind) edges keeping the lowest weight', () => {
    const rs = [
      res('a', { relationships: [readEdge('b', ev(1), { weight: 5 }), readEdge('b', ev(2), { weight: 2 }), readEdge('b', ev(3), { weight: 4 })] }),
      res('b', { type: 'data' }),
    ];
    const { graph } = buildGraph(rs);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]!.weight).toBe(2);
    expect(graph.edges[0]!.evidence.line).toBe(2);
  });

  it('breaks weight ties by evidence, independent of order', () => {
    const mk = (order: number[]) =>
      buildGraph([
        res('a', { relationships: order.map((l) => readEdge('b', ev(l))) }),
        res('b', { type: 'data' }),
      ]).graph;
    expect(mk([1, 2, 3])).toEqual(mk([3, 2, 1]));
    expect(mk([1, 2, 3]).edges[0]!.evidence.line).toBe(1);
  });

  it('sorts nodes by id and edges by from, to, kind', () => {
    const { graph } = buildGraph([
      res('z', { relationships: [readEdge('a', ev())] }),
      res('a', { type: 'data' }),
    ]);
    expect(graph.nodes.map((n) => n.id)).toEqual(['compute:z', 'data:a', 'internet']);
  });

  it('accepts self-loops', () => {
    const { graph } = buildGraph([res('a', { type: 'identity', relationships: [{ to: 'a', kind: 'escalate', evidence: ev() }] })]);
    expect(graph.edges[0]).toMatchObject({ from: 'identity:a', to: 'identity:a', kind: 'escalate', weight: 3 });
  });
});

describe('internet node and fromInternet', () => {
  it('creates an internet edge from fromInternet', () => {
    const { graph } = buildGraph([res('lb', { type: 'entry', fromInternet: [{ kind: 'network', evidence: ev() }] })]);
    expect(graph.edges).toMatchObject([{ from: 'internet', to: 'entry:lb', kind: 'network', weight: 1, technique: 'T1190' }]);
    expect(graph.nodes.filter((n) => n.type === 'internet')).toHaveLength(1);
  });
  it('rejects the reserved address', () => {
    expect(codeOf(() => buildGraph([res('internet')]))).toBe('RESERVED_ADDRESS');
  });
  it('rejects a resource of type internet', () => {
    expect(codeOf(() => buildGraph([res('x', { type: 'internet' as never })]))).toBe('INVALID_RESOURCE');
  });
  it('rejects addresses that look like node ids', () => {
    expect(codeOf(() => buildGraph([res('data:foo')]))).toBe('INVALID_RESOURCE');
    expect(codeOf(() => buildGraph([res('internet:foo')]))).toBe('INVALID_RESOURCE');
  });
});

describe('sensitivity', () => {
  it('is accepted on every node type', () => {
    for (const type of ['entry', 'compute', 'identity', 'policy', 'data', 'secret', 'ai', 'logging'] as const) {
      const { graph } = buildGraph([res('x', { type, sensitivity: 0.8 })]);
      expect(graph.nodes.find((n) => n.id === `${type}:x`)!.sensitivity).toBe(0.8);
    }
  });
  it('rejects out-of-range values', () => {
    expect(codeOf(() => buildGraph([res('x', { sensitivity: 1.5 })]))).toBe('INVALID_RESOURCE');
    expect(codeOf(() => buildGraph([res('x', { exposure: -1 })]))).toBe('INVALID_RESOURCE');
  });
});

describe('errors', () => {
  it('rejects duplicate addresses naming the address', () => {
    expect(codeOf(() => buildGraph([res('x'), res('x')]))).toBe('DUPLICATE_ADDRESS');
    expect(() => buildGraph([res('x'), res('x')])).toThrowError(/"x"/);
  });
  it('rejects malformed resources', () => {
    expect(codeOf(() => buildGraph([{ nope: true } as never]))).toBe('INVALID_RESOURCE');
  });
});

describe('link()', () => {
  it('adds a relationship by address', () => {
    const { graph } = new GraphBuilder()
      .addResources([res('a'), res('b', { type: 'data' })])
      .link('a', readEdge('b', ev()))
      .build();
    expect(graph.edges).toHaveLength(1);
  });
  it('gives the same graph as declaring the relationship on the resource', () => {
    const declared = buildGraph([res('a', { relationships: [readEdge('b', ev())] }), res('b', { type: 'data' })]).graph;
    const linked = new GraphBuilder().addResources([res('a'), res('b', { type: 'data' })]).link('a', readEdge('b', ev())).build().graph;
    expect(linked).toEqual(declared);
  });
  it('throws on an unknown link source in both modes', () => {
    for (const strict of [true, false]) {
      expect(codeOf(() => new GraphBuilder().addResource(res('b')).link('ghost', readEdge('b', ev())).build({ strict }))).toBe('MISSING_TARGET');
    }
  });
});

describe('strict and lenient modes', () => {
  const dangling: NormalizedResource[] = [
    res('a', { relationships: [readEdge('b', ev()), networkEdge('missing', ev())] }),
    res('b', { type: 'data' }),
    res('c', { relationships: [writeEdge('gone', ev())] }),
  ];

  it('strict is the default and throws MISSING_TARGET naming source and target', () => {
    expect(codeOf(() => buildGraph(dangling))).toBe('MISSING_TARGET');
    expect(() => buildGraph(dangling)).toThrowError(/"a".*"missing"|"c".*"gone"/);
    expect(codeOf(() => buildGraph(dangling, { strict: true }))).toBe('MISSING_TARGET');
  });

  it('lenient skips the relationship, builds the rest, and records sorted warnings', () => {
    const result = buildGraph(dangling, { strict: false });
    expect(result.graph.edges).toHaveLength(1);
    expect(result.warnings.map((w) => [w.code, w.address])).toEqual([
      ['MISSING_TARGET', 'a'],
      ['MISSING_TARGET', 'c'],
    ]);
    expect(result.warnings[0]!.message).toContain('missing');
  });

  it('lenient warnings do not depend on resource order', () => {
    const forward = buildGraph(dangling, { strict: false });
    const backward = buildGraph([...dangling].reverse(), { strict: false });
    expect(backward.warnings).toEqual(forward.warnings);
    expect(backward.graph).toEqual(forward.graph);
  });

  it('strict has no warnings and both modes agree when nothing is skipped', () => {
    const ok = [res('a', { relationships: [readEdge('b', ev())] }), res('b', { type: 'data' })];
    const s = buildGraph(ok, { strict: true });
    const l = buildGraph(ok, { strict: false });
    expect(s.warnings).toEqual([]);
    expect(l.warnings).toEqual([]);
    expect(l.graph).toEqual(s.graph);
  });

  it('duplicate addresses, invalid weights and unknown pins still throw in lenient mode', () => {
    expect(codeOf(() => buildGraph([res('x'), res('x')], { strict: false }))).toBe('DUPLICATE_ADDRESS');
    expect(
      codeOf(() => buildGraph([res('a', { relationships: [readEdge('a', ev(), { weight: 0 })] })], { strict: false })),
    ).toBe('INVALID_WEIGHT');
    expect(codeOf(() => buildGraph([res('a')], { strict: false, crownJewelPins: ['nope'] }))).toBe('UNKNOWN_PIN');
  });
});

describe('pins and requiredAccess resolution', () => {
  const rs = [res('vm'), res('db', { type: 'data' })];

  it('resolves node ids and addresses to the same node id', () => {
    expect(buildGraph(rs, { crownJewelPins: ['db'] }).crownJewelPins).toEqual(['data:db']);
    expect(buildGraph(rs, { crownJewelPins: ['data:db'] }).crownJewelPins).toEqual(['data:db']);
  });
  it('accepts a pin on any node type, including compute and internet', () => {
    expect(buildGraph(rs, { crownJewelPins: ['vm', 'internet'] }).crownJewelPins).toEqual(['compute:vm', 'internet']);
  });
  it('sorts and de-duplicates pins', () => {
    expect(buildGraph(rs, { crownJewelPins: ['vm', 'db', 'data:db', 'compute:vm'] }).crownJewelPins).toEqual(['compute:vm', 'data:db']);
  });
  it('throws UNKNOWN_PIN naming the entry', () => {
    expect(codeOf(() => buildGraph(rs, { crownJewelPins: ['ghost'] }))).toBe('UNKNOWN_PIN');
    expect(() => buildGraph(rs, { crownJewelPins: ['ghost'] })).toThrowError(/ghost/);
  });
  it('resolves requiredAccess endpoints in either form, sorted and de-duplicated', () => {
    const out = buildGraph(rs, {
      requiredAccess: [
        { from: 'vm', to: 'db', kind: 'read' },
        { from: 'compute:vm', to: 'data:db', kind: 'read' },
        { from: 'vm', to: 'db', kind: 'network' },
      ],
    }).requiredAccess;
    expect(out).toEqual([
      { from: 'compute:vm', to: 'data:db', kind: 'network' },
      { from: 'compute:vm', to: 'data:db', kind: 'read' },
    ]);
  });
  it('rejects unknown endpoints and unknown kinds', () => {
    expect(codeOf(() => buildGraph(rs, { requiredAccess: [{ from: 'vm', to: 'ghost', kind: 'read' }] }))).toBe('UNKNOWN_REQUIRED_ACCESS');
    expect(codeOf(() => buildGraph(rs, { requiredAccess: [{ from: 'vm', to: 'db', kind: 'teleport' as never }] }))).toBe('UNKNOWN_REQUIRED_ACCESS');
  });
});

describe('edge confidence', () => {
  const build = (confidences: Array<'certain' | 'conditional' | undefined>) =>
    buildGraph([
      res('a', {
        relationships: confidences.map((c, i) =>
          readEdge('b', ev(i + 1), c === undefined ? {} : { confidence: c }),
        ),
      }),
      res('b', { type: 'data' }),
    ]).graph.edges;

  it('defaults to certain', () => {
    expect(build([undefined])[0]!.confidence).toBe('certain');
  });
  it('keeps conditional when declared', () => {
    expect(build(['conditional'])[0]!.confidence).toBe('conditional');
  });
  it('merges to certain if any duplicate is certain, in any order', () => {
    expect(build(['conditional', 'certain'])[0]!.confidence).toBe('certain');
    expect(build(['certain', 'conditional'])[0]!.confidence).toBe('certain');
    expect(build(['conditional', undefined, 'conditional'])[0]!.confidence).toBe('certain');
  });
  it('merges to conditional only when every duplicate is conditional', () => {
    const edges = build(['conditional', 'conditional']);
    expect(edges).toHaveLength(1);
    expect(edges[0]!.confidence).toBe('conditional');
  });
  it('does not let confidence change the chosen weight or evidence', () => {
    const edges = buildGraph([
      res('a', {
        relationships: [
          readEdge('b', ev(1), { weight: 2, confidence: 'conditional' }),
          readEdge('b', ev(2), { weight: 4, confidence: 'certain' }),
        ],
      }),
      res('b', { type: 'data' }),
    ]).graph.edges;
    expect(edges[0]).toMatchObject({ weight: 2, confidence: 'certain' });
    expect(edges[0]!.evidence.line).toBe(1);
  });
  it('passes confidence through fromInternet', () => {
    const { graph } = buildGraph([
      res('lb', { type: 'entry', fromInternet: [{ kind: 'invoke', confidence: 'conditional', evidence: ev() }] }),
    ]);
    expect(graph.edges[0]).toMatchObject({ from: 'internet', kind: 'invoke', confidence: 'conditional' });
  });
});
