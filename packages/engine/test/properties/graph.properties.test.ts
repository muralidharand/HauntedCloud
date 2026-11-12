import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  EdgeSchema,
  NodeSchema,
  SecurityGraphSchema,
  buildGraph,
  canonicalize,
  compareStrings,
  deserializeGraph,
  fromGraphology,
  serializeGraph,
  toGraphology,
  scan,
} from '../../src/index';
import {
  NUM_RUNS,
  arbBuildOptionsFor,
  arbRawGraph,
  arbResources,
  arbResourcesAndPermutation,
} from './generators';

const runs = { numRuns: NUM_RUNS };

describe('determinism', () => {
  it('same input twice gives identical canonical JSON', () => {
    fc.assert(
      fc.property(arbResources(), (rs) => {
        expect(serializeGraph(buildGraph(rs).graph)).toBe(serializeGraph(buildGraph(rs).graph));
      }),
      runs,
    );
  });

  it('a full permutation of the same resources (inner lists shuffled) gives identical canonical JSON', () => {
    fc.assert(
      fc.property(arbResourcesAndPermutation(), ({ original, permuted }) => {
        // A permutation keeps every resource: it is not a subset.
        expect(permuted).toHaveLength(original.length);
        expect(new Set(permuted.map((r) => r.address))).toEqual(new Set(original.map((r) => r.address)));
        expect(serializeGraph(buildGraph(permuted).graph)).toBe(serializeGraph(buildGraph(original).graph));
      }),
      runs,
    );
  });

  it('holds in lenient mode with dangling targets, including identical warnings', () => {
    fc.assert(
      fc.property(arbResourcesAndPermutation({ dangling: true }), ({ original, permuted }) => {
        const a = buildGraph(original, { strict: false });
        const b = buildGraph(permuted, { strict: false });
        expect(serializeGraph(b.graph)).toBe(serializeGraph(a.graph));
        expect(b.warnings).toEqual(a.warnings);
      }),
      runs,
    );
  });

  it('resolved pins and requiredAccess are order independent', () => {
    fc.assert(
      fc.property(
        arbResourcesAndPermutation().chain((p) => arbBuildOptionsFor(p.original).map((o) => ({ ...p, o }))),
        ({ original, permuted, o }) => {
          const a = buildGraph(original, o);
          const b = buildGraph(permuted, o);
          expect(b.crownJewelPins).toEqual(a.crownJewelPins);
          expect(b.requiredAccess).toEqual(a.requiredAccess);
        },
      ),
      runs,
    );
  });

  it('scan() is deterministic', () => {
    fc.assert(
      fc.property(arbResourcesAndPermutation({ dangling: true }), ({ original, permuted }) => {
        expect(scan({ resources: permuted })).toEqual(scan({ resources: original }));
      }),
      runs,
    );
  });
});

describe('structural invariants', () => {
  it('every edge endpoint exists, in the plain and graphology forms', () => {
    fc.assert(
      fc.property(arbResources(), (rs) => {
        const { graph, g } = buildGraph(rs);
        const ids = new Set(graph.nodes.map((n) => n.id));
        for (const e of graph.edges) {
          expect(ids.has(e.from)).toBe(true);
          expect(ids.has(e.to)).toBe(true);
        }
        g.forEachEdge((_k, _a, source, target) => {
          expect(g.hasNode(source)).toBe(true);
          expect(g.hasNode(target)).toBe(true);
        });
      }),
      runs,
    );
  });

  it('every edge endpoint exists in lenient mode with dangling targets', () => {
    fc.assert(
      fc.property(arbResources({ dangling: true }), (rs) => {
        const { graph } = buildGraph(rs, { strict: false });
        const ids = new Set(graph.nodes.map((n) => n.id));
        for (const e of graph.edges) {
          expect(ids.has(e.from) && ids.has(e.to)).toBe(true);
        }
      }),
      runs,
    );
  });

  it('exactly one internet node with id "internet"', () => {
    fc.assert(
      fc.property(arbResources(), (rs) => {
        const internet = buildGraph(rs).graph.nodes.filter((n) => n.type === 'internet');
        expect(internet).toHaveLength(1);
        expect(internet[0]!.id).toBe('internet');
      }),
      runs,
    );
  });

  it('node ids and edge keys are unique, output is sorted, and everything validates', () => {
    fc.assert(
      fc.property(arbResources(), (rs) => {
        const { graph } = buildGraph(rs);
        expect(SecurityGraphSchema.safeParse(graph).success).toBe(true);
        graph.nodes.forEach((n) => expect(NodeSchema.safeParse(n).success).toBe(true));
        graph.edges.forEach((e) => {
          expect(EdgeSchema.safeParse(e).success).toBe(true);
          expect(e.weight).toBeGreaterThan(0);
          expect(e.weight).toBeLessThanOrEqual(10);
        });
        expect(new Set(graph.nodes.map((n) => n.id)).size).toBe(graph.nodes.length);
        expect(new Set(graph.edges.map((e) => `${e.from}|${e.kind}|${e.to}`)).size).toBe(graph.edges.length);
        const ids = graph.nodes.map((n) => n.id);
        expect(ids).toEqual([...ids].sort(compareStrings));
        const keys = graph.edges.map((e) => [e.from, e.to, e.kind].join('\u0000'));
        expect(keys).toEqual([...keys].sort(compareStrings));
      }),
      runs,
    );
  });

  it('strict and lenient modes agree when no target is missing', () => {
    fc.assert(
      fc.property(arbResources(), (rs) => {
        const strict = buildGraph(rs, { strict: true });
        const lenient = buildGraph(rs, { strict: false });
        expect(lenient.graph).toEqual(strict.graph);
        expect(lenient.warnings).toEqual([]);
      }),
      runs,
    );
  });

  it('lenient mode warns once per dangling relationship and strict mode throws', () => {
    fc.assert(
      fc.property(arbResources({ dangling: true }), (rs) => {
        const known = new Set(rs.map((r) => r.address));
        const expected = rs.flatMap((r) => (r.relationships ?? []).filter((rel) => !known.has(rel.to))).length;
        expect(buildGraph(rs, { strict: false }).warnings).toHaveLength(expected);
        if (expected > 0) expect(() => buildGraph(rs)).toThrowError(/MISSING_TARGET/);
      }),
      runs,
    );
  });
});

describe('JSON round trip', () => {
  it('is lossless for built graphs and re-serializes byte-identically', () => {
    fc.assert(
      fc.property(arbResources(), (rs) => {
        const { graph } = buildGraph(rs);
        const json = serializeGraph(graph);
        const back = deserializeGraph(json);
        expect(back).toEqual(graph);
        expect(serializeGraph(back)).toBe(json);
      }),
      runs,
    );
  });

  it('is lossless for arbitrary schema-valid graphs (after canonicalize)', () => {
    fc.assert(
      fc.property(arbRawGraph, (raw) => {
        const canonical = canonicalize(raw);
        const json = serializeGraph(raw);
        expect(deserializeGraph(json)).toEqual(canonical);
        expect(serializeGraph(deserializeGraph(json))).toBe(json);
        expect(canonicalize(canonical)).toEqual(canonical);
      }),
      runs,
    );
  });

  it('survives conversion to and from graphology', () => {
    fc.assert(
      fc.property(arbRawGraph, (raw) => {
        expect(fromGraphology(toGraphology(raw))).toEqual(canonicalize(raw));
      }),
      runs,
    );
  });
});
