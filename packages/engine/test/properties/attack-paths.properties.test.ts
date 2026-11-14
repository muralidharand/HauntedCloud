import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { analyzeAttackPaths, scan, type AttackPath, type SecurityGraph } from '../../src/index';
import { CROWN_JEWEL_THRESHOLD } from '../../src/index';
import {
  FINDING_POOL,
  K_ALL,
  NUM_RUNS,
  arbAnalysisCase,
  makeEdge,
  reordered,
  withEdgeConfidence,
  withFinding,
  withoutEdge,
} from './analysis-generators';
import { arbResourcesAndPermutation } from './generators';
import { EDGE_KINDS } from '../../src/index';

const run = { numRuns: NUM_RUNS };

const sequences = (paths: readonly AttackPath[]): Set<string> => new Set(paths.map((p) => p.nodes.join('>')));
const withoutRisk = (paths: readonly AttackPath[]) => paths.map((p) => ({ ...p, risk: undefined }));
const edgeId = (e: { from: string; to: string; kind: string }): string => `${e.from}|${e.kind}|${e.to}`;

/** Every simple path from `internet` to `jewel` over node pairs that have at least one edge (brute force). */
function bruteForce(graph: SecurityGraph, jewel: string): Set<string> {
  const next = new Map<string, Set<string>>();
  for (const e of graph.edges) {
    if (e.from === e.to) continue;
    next.set(e.from, (next.get(e.from) ?? new Set()).add(e.to));
  }
  const found = new Set<string>();
  const visit = (at: string, trail: string[]): void => {
    if (at === jewel) {
      found.add(trail.join('>'));
      return;
    }
    for (const to of next.get(at) ?? []) if (!trail.includes(to)) visit(to, [...trail, to]);
  };
  if (jewel !== 'internet') visit('internet', ['internet']);
  return found;
}

describe('attack paths: validity (graph-model.md property 3)', () => {
  it('every path starts at internet, ends at a crown jewel, has no repeated node, and every step is an existing edge', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const result = analyzeAttackPaths(graph, pins, { kPathsPerJewel: K_ALL });
        const jewels = new Set(result.crownJewels.map((j) => j.node));
        const edges = new Map(graph.edges.map((e) => [edgeId(e), e]));
        for (const p of result.attackPaths) {
          expect(p.nodes[0]).toBe('internet');
          expect(jewels.has(p.nodes[p.nodes.length - 1] as string)).toBe(true);
          expect(p.jewel).toBe(p.nodes[p.nodes.length - 1]);
          expect(new Set(p.nodes).size).toBe(p.nodes.length);
          expect(p.entryPoint).toBe(p.nodes[1]);
          expect(p.steps).toHaveLength(p.nodes.length - 1);
          expect(p.edgeKinds).toEqual(p.steps.map((s) => s.kind));
          p.steps.forEach((s, i) => {
            expect(s.from).toBe(p.nodes[i]);
            expect(s.to).toBe(p.nodes[i + 1]);
            expect(s.edges[0]?.kind).toBe(s.kind);
            for (const listed of s.edges) {
              const real = edges.get(edgeId({ from: s.from, to: s.to, kind: listed.kind }));
              expect(real, `${s.from} -${listed.kind}-> ${s.to} must exist`).toBeDefined();
              expect(listed.weight).toBe(real!.weight);
              expect(listed.confidence).toBe(real!.confidence);
              expect(listed.evidence).toEqual(real!.evidence);
              expect(listed.technique).toBe(real!.technique);
            }
          });
          expect(p.totalWeight).toBe(p.steps.reduce((sum, s) => sum + s.weight, 0));
          expect(p.confidence).toBe(p.steps.some((s) => s.confidence === 'conditional') ? 'conditional' : 'certain');
        }
        for (const e of result.entryPoints) expect(graph.edges.some((x) => x.from === 'internet' && x.to === e.node)).toBe(true);
      }),
      run,
    );
  });

  it('the same checks hold on real scans: random resources through the builder', () => {
    fc.assert(
      fc.property(arbResourcesAndPermutation({ dangling: true }), ({ original }) => {
        const result = scan({ resources: original });
        const edges = new Set(result.graph.edges.map(edgeId));
        const jewels = new Set(result.crownJewels.map((j) => j.node));
        for (const p of result.attackPaths) {
          expect(p.nodes[0]).toBe('internet');
          expect(jewels.has(p.jewel)).toBe(true);
          expect(new Set(p.nodes).size).toBe(p.nodes.length);
          p.steps.forEach((s) => expect(edges.has(edgeId({ from: s.from, to: s.to, kind: s.kind }))).toBe(true));
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe('attack paths: removing an edge never creates a path (graph-model.md property 2)', () => {
  it('after removing any one edge the node sequences are a subset of the earlier ones (k above the path count)', () => {
    fc.assert(
      fc.property(arbAnalysisCase, fc.nat(), ({ graph, pins }, pick) => {
        fc.pre(graph.edges.length > 0);
        const before = sequences(analyzeAttackPaths(graph, pins, { kPathsPerJewel: K_ALL }).attackPaths);
        const after = sequences(analyzeAttackPaths(withoutEdge(graph, pick % graph.edges.length), pins, { kPathsPerJewel: K_ALL }).attackPaths);
        for (const seq of after) expect(before.has(seq), `${seq} appeared after removing an edge`).toBe(true);
      }),
      run,
    );
  });
});

describe('attack paths: determinism (graph-model.md property 6)', () => {
  it('the same input twice, and nodes and edges in another order, give an equal result, ordering included', () => {
    fc.assert(
      fc.property(arbAnalysisCase, fc.nat(), ({ graph, pins }, shift) => {
        const first = analyzeAttackPaths(graph, pins);
        expect(analyzeAttackPaths(graph, pins)).toEqual(first);
        expect(analyzeAttackPaths(reordered(graph, shift), [...pins].reverse())).toEqual(first);
      }),
      run,
    );
  });

  it('scan() with the same resources in another order, with dangling targets, gives an equal analysis', () => {
    fc.assert(
      fc.property(arbResourcesAndPermutation({ dangling: true }), ({ original, permuted }) => {
        const a = scan({ resources: original });
        const b = scan({ resources: permuted });
        expect(b.attackPaths).toEqual(a.attackPaths);
        expect(b.entryPoints).toEqual(a.entryPoints);
        expect(b.crownJewels).toEqual(a.crownJewels);
      }),
      { numRuns: 100 },
    );
  });
});

describe('attack paths: order, ids and the k limit', () => {
  it('paths are sorted by (rankWeight, nodes) with ids P1..Pn without gaps', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const { attackPaths } = analyzeAttackPaths(graph, pins);
        expect(attackPaths.map((p) => p.id)).toEqual(attackPaths.map((_, i) => `P${i + 1}`));
        for (let i = 1; i < attackPaths.length; i++) {
          const a = attackPaths[i - 1]!;
          const b = attackPaths[i]!;
          expect(a.rankWeight < b.rankWeight || (a.rankWeight === b.rankWeight && a.nodes.join('>') <= b.nodes.join('>'))).toBe(true);
        }
      }),
      run,
    );
  });

  it('keeps at most k paths per jewel, and k = 1 keeps the cheapest path of each reachable jewel', () => {
    fc.assert(
      fc.property(arbAnalysisCase, fc.integer({ min: 1, max: 4 }), ({ graph, pins }, k) => {
        const limited = analyzeAttackPaths(graph, pins, { kPathsPerJewel: k });
        const all = analyzeAttackPaths(graph, pins, { kPathsPerJewel: K_ALL });
        for (const jewel of new Set(limited.attackPaths.map((p) => p.jewel))) {
          const mine = limited.attackPaths.filter((p) => p.jewel === jewel);
          const every = all.attackPaths.filter((p) => p.jewel === jewel);
          expect(mine.length).toBe(Math.min(k, every.length));
          expect(mine.map((p) => p.rankWeight)).toEqual(every.slice(0, mine.length).map((p) => p.rankWeight));
        }
        for (const jewel of new Set(all.attackPaths.map((p) => p.jewel))) expect(limited.attackPaths.some((p) => p.jewel === jewel)).toBe(true);
      }),
      run,
    );
  });
});

describe('attack paths: search is exhaustive (risk-scoring.md property 7)', () => {
  it('with k above the path count, the node sequences equal brute-force enumeration of all simple paths to every jewel', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const result = analyzeAttackPaths(graph, pins, { kPathsPerJewel: K_ALL });
        const expected = new Set<string>();
        for (const j of result.crownJewels) for (const seq of bruteForce(graph, j.node)) expected.add(seq);
        expect(sequences(result.attackPaths)).toEqual(expected);
        expect(result.attackPaths).toHaveLength(expected.size);
      }),
      run,
    );
  });
});

describe('attack paths: conditional edges (risk-scoring.md property 9)', () => {
  it('marking one edge conditional removes no path, changes no node sequence and no stored edge weight; ranks never get easier', () => {
    fc.assert(
      fc.property(arbAnalysisCase, fc.nat(), ({ graph, pins }, pick) => {
        fc.pre(graph.edges.length > 0);
        const index = pick % graph.edges.length;
        const flipped = withEdgeConfidence(graph, index, 'conditional');
        const a = analyzeAttackPaths(graph, pins, { kPathsPerJewel: K_ALL });
        const b = analyzeAttackPaths(flipped, pins, { kPathsPerJewel: K_ALL });
        expect(sequences(b.attackPaths)).toEqual(sequences(a.attackPaths));
        const before = new Map(a.attackPaths.map((p) => [p.nodes.join('>'), p]));
        for (const p of b.attackPaths) {
          const old = before.get(p.nodes.join('>'))!;
          // The stored weights never change; only which parallel edge is primary can (the flipped edge ranks one harder).
          p.steps.forEach((s, i) => {
            const oldStep = old.steps[i]!;
            expect(s.edges).toHaveLength(oldStep.edges.length);
            if (oldStep.edges.length === 1) expect(s.weight).toBe(oldStep.weight);
            for (const edge of s.edges) expect(oldStep.edges.some((e) => e.kind === edge.kind && e.weight === edge.weight)).toBe(true);
          });
          expect(p.rankWeight).toBeGreaterThanOrEqual(old.rankWeight);
        }
      }),
      run,
    );
  });

  it('a path is conditional exactly when one of its steps has only conditional edges, and is never dropped', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const allConditional: SecurityGraph = { ...graph, edges: graph.edges.map((e) => ({ ...e, confidence: 'conditional' as const })) };
        const certain = analyzeAttackPaths(graph, pins, { kPathsPerJewel: K_ALL });
        const conditional = analyzeAttackPaths(allConditional, pins, { kPathsPerJewel: K_ALL });
        expect(sequences(conditional.attackPaths)).toEqual(sequences(certain.attackPaths));
        for (const p of conditional.attackPaths) expect(p.confidence).toBe('conditional');
      }),
      run,
    );
  });
});

describe('attack paths: vulnerability and port findings (risk-scoring.md property 8)', () => {
  it('adding a finding changes no path, no weight and no order, and never lowers a score', () => {
    fc.assert(
      fc.property(arbAnalysisCase, fc.nat(), fc.constantFrom(...FINDING_POOL), ({ graph, pins }, pick, finding) => {
        const node = graph.nodes[pick % graph.nodes.length]!;
        const before = analyzeAttackPaths(graph, pins, { kPathsPerJewel: K_ALL });
        const after = analyzeAttackPaths(withFinding(graph, node.id, finding), pins, { kPathsPerJewel: K_ALL });
        expect(withoutRisk(after.attackPaths)).toEqual(withoutRisk(before.attackPaths));
        before.attackPaths.forEach((p, i) => expect(after.attackPaths[i]!.risk.score).toBeGreaterThanOrEqual(p.risk.score));
      }),
      run,
    );
  });

  it('more findings never lower a score: a superset of findings scores at least as high on every path', () => {
    fc.assert(
      fc.property(
        arbAnalysisCase,
        fc.array(fc.tuple(fc.nat(), fc.constantFrom(...FINDING_POOL)), { maxLength: 6 }),
        ({ graph, pins }, additions) => {
          let grown = graph;
          const scoresAfterEach: number[][] = [analyzeAttackPaths(grown, pins).attackPaths.map((p) => p.risk.score)];
          for (const [pick, finding] of additions) {
            grown = withFinding(grown, graph.nodes[pick % graph.nodes.length]!.id, finding);
            scoresAfterEach.push(analyzeAttackPaths(grown, pins).attackPaths.map((p) => p.risk.score));
          }
          for (let i = 1; i < scoresAfterEach.length; i++) {
            scoresAfterEach[i]!.forEach((score, j) => expect(score).toBeGreaterThanOrEqual(scoresAfterEach[i - 1]![j]!));
          }
        },
      ),
      run,
    );
  });

  it('more open admin ports never lower the score, and three admin ports score the same as one (once per finding type)', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const clean: SecurityGraph = { ...graph, nodes: graph.nodes.map((n) => ({ ...n, findings: [] })) };
        const base = analyzeAttackPaths(clean, pins);
        for (const entry of base.entryPoints) {
          const one = analyzeAttackPaths(withFinding(clean, entry.node, 'net:admin-port-open:22'), pins);
          const three = [22, 3306, 5432].reduce((g, port) => withFinding(g, entry.node, `net:admin-port-open:${port}`), clean);
          const threeResult = analyzeAttackPaths(three, pins);
          one.attackPaths.forEach((p, i) => {
            expect(p.risk.score).toBeGreaterThanOrEqual(base.attackPaths[i]!.risk.score);
            expect(threeResult.attackPaths[i]!.risk).toEqual(p.risk);
          });
        }
      }),
      run,
    );
  });

  it('net:all-ports-open scores at least as high as any single admin port finding, and both together at least as high as either', () => {
    fc.assert(
      fc.property(arbAnalysisCase, fc.constantFrom(22, 3389, 3306, 5432, 1433, 1521, 27017, 6379, 9200), ({ graph, pins }, port) => {
        const clean: SecurityGraph = { ...graph, nodes: graph.nodes.map((n) => ({ ...n, findings: [] })) };
        const base = analyzeAttackPaths(clean, pins);
        for (const entry of base.entryPoints) {
          const admin = analyzeAttackPaths(withFinding(clean, entry.node, `net:admin-port-open:${port}`), pins);
          const all = analyzeAttackPaths(withFinding(clean, entry.node, 'net:all-ports-open'), pins);
          const both = analyzeAttackPaths(withFinding(withFinding(clean, entry.node, 'net:all-ports-open'), entry.node, `net:admin-port-open:${port}`), pins);
          admin.attackPaths.forEach((p, i) => {
            expect(all.attackPaths[i]!.risk.score).toBeGreaterThanOrEqual(p.risk.score);
            expect(both.attackPaths[i]!.risk.score).toBeGreaterThanOrEqual(all.attackPaths[i]!.risk.score);
            expect(all.attackPaths[i]!.risk.exploitability).toBeGreaterThanOrEqual(p.risk.exploitability);
          });
        }
      }),
      run,
    );
  });
});

describe('attack paths: parallel edges collapse (risk-scoring.md property 10)', () => {
  it('adding an edge of another kind between an already connected pair adds no path', () => {
    fc.assert(
      fc.property(
        arbAnalysisCase,
        fc.nat(),
        fc.constantFrom(...EDGE_KINDS),
        fc.integer({ min: 1, max: 10 }),
        fc.constantFrom('certain' as const, 'conditional' as const),
        ({ graph, pins }, pick, kind, weight, confidence) => {
          fc.pre(graph.edges.length > 0);
          const base = graph.edges[pick % graph.edges.length]!;
          fc.pre(!graph.edges.some((e) => e.from === base.from && e.to === base.to && e.kind === kind));
          const extended: SecurityGraph = { ...graph, edges: [...graph.edges, makeEdge(base.from, base.to, kind, weight, confidence)] };
          const a = analyzeAttackPaths(graph, pins, { kPathsPerJewel: K_ALL });
          const b = analyzeAttackPaths(extended, pins, { kPathsPerJewel: K_ALL });
          expect(sequences(b.attackPaths)).toEqual(sequences(a.attackPaths));
          expect(b.attackPaths).toHaveLength(a.attackPaths.length);
        },
      ),
      run,
    );
  });

  it('the listed edges of a step are all the edges of that node pair, primary first by (effective weight, kind)', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        for (const p of analyzeAttackPaths(graph, pins, { kPathsPerJewel: K_ALL }).attackPaths) {
          for (const s of p.steps) {
            const real = graph.edges.filter((e) => e.from === s.from && e.to === s.to);
            expect(s.edges).toHaveLength(real.length);
            const effective = (e: { weight: number; confidence: string }): number => e.weight + (e.confidence === 'conditional' ? 1 : 0);
            for (let i = 1; i < s.edges.length; i++) {
              const a = s.edges[i - 1]!;
              const b = s.edges[i]!;
              expect(effective(a) < effective(b) || (effective(a) === effective(b) && a.kind < b.kind)).toBe(true);
            }
            expect(s.confidence).toBe(s.edges.some((e) => e.confidence === 'certain') ? 'certain' : 'conditional');
          }
        }
      }),
      run,
    );
  });
});

describe('attack paths: bounds (risk-scoring.md property 11)', () => {
  it('every factor is in 0..1, exposure and impact are above 0 (impact at least the crown jewel threshold), every score is an integer 0..100', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        for (const p of analyzeAttackPaths(graph, pins).attackPaths) {
          for (const f of [p.risk.exposure, p.risk.exploitability, p.risk.impact]) {
            expect(f).toBeGreaterThanOrEqual(0);
            expect(f).toBeLessThanOrEqual(1);
          }
          expect(p.risk.exposure).toBeGreaterThan(0);
          expect(p.risk.impact).toBeGreaterThanOrEqual(CROWN_JEWEL_THRESHOLD);
          expect(Number.isInteger(p.risk.score)).toBe(true);
          expect(p.risk.score).toBeGreaterThanOrEqual(0);
          expect(p.risk.score).toBeLessThanOrEqual(100);
        }
      }),
      run,
    );
  });

  it('a conditional path never scores higher than the same path made certain', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const allCertain: SecurityGraph = { ...graph, edges: graph.edges.map((e) => ({ ...e, confidence: 'certain' as const })) };
        const allConditional: SecurityGraph = { ...graph, edges: graph.edges.map((e) => ({ ...e, confidence: 'conditional' as const })) };
        const certain = new Map(analyzeAttackPaths(allCertain, pins, { kPathsPerJewel: K_ALL }).attackPaths.map((p) => [p.nodes.join('>'), p.risk.score]));
        for (const p of analyzeAttackPaths(allConditional, pins, { kPathsPerJewel: K_ALL }).attackPaths) {
          expect(p.risk.score).toBeLessThanOrEqual(certain.get(p.nodes.join('>'))!);
        }
      }),
      run,
    );
  });

  it('the analysis never mutates its input', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const before = JSON.stringify({ graph, pins });
        analyzeAttackPaths(graph, pins);
        expect(JSON.stringify({ graph, pins })).toBe(before);
      }),
      run,
    );
  });
});
