import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  EDGE_KINDS,
  analyzeAttackPaths,
  bfsFrom,
  blastRadius,
  chokePoints,
  isLeakSubject,
  leakSimulation,
  listCrownJewels,
  makeFixCostContext,
  minimalFixSet,
  stepFixCost,
  type AttackPath,
  type Edge,
  type RequiredAccess,
  type SecurityGraph,
} from '../../src/index';
import { collapseEdges } from '../../src/analysis/collapse';
import { edgeKey } from '../../src/graph/serialize';
import { K_ALL, NUM_RUNS, arbAnalysisCase, arbFixCase, makeEdge, reordered } from './analysis-generators';

// Properties of the blast-radius spec (.kiro/specs/blast-radius/requirements.md, Requirement 7) and
// properties 1 and 5 of .kiro/steering/graph-model.md. Each test names the property it covers.

const run = { numRuns: NUM_RUNS };
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const idsOf = (graph: SecurityGraph): string[] => graph.nodes.map((n) => n.id);
const sequencesOf = (paths: readonly AttackPath[]): Set<string> => new Set(paths.map((p) => p.nodes.join('>')));
const withoutPair = (graph: SecurityGraph, from: string, to: string): SecurityGraph => ({ ...graph, edges: graph.edges.filter((e) => !(e.from === from && e.to === to)) });
const withoutNodeEdges = (graph: SecurityGraph, id: string): SecurityGraph => ({ ...graph, edges: graph.edges.filter((e) => e.from !== id && e.to !== id) });
const analyze = (graph: SecurityGraph, pins: string[]): AttackPath[] => analyzeAttackPaths(graph, pins, { kPathsPerJewel: K_ALL }).attackPaths;

/** Independent shortest hop distances (relaxation until nothing changes), not the engine's BFS. */
function bruteDistances(graph: SecurityGraph, start: string): Map<string, number> {
  const nodes = new Set(idsOf(graph));
  const dist = new Map<string, number>([[start, 0]]);
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of graph.edges) {
      if (!nodes.has(e.from) || !nodes.has(e.to)) continue;
      const from = dist.get(e.from);
      if (from === undefined) continue;
      const known = dist.get(e.to);
      if (known === undefined || from + 1 < known) {
        dist.set(e.to, from + 1);
        changed = true;
      }
    }
  }
  return dist;
}

/** Jewels reachable from the internet once the given node pairs are removed (BFS over the whole graph). */
function reachableJewels(graph: SecurityGraph, removed: ReadonlyArray<{ from: string; to: string }>, pins: string[]): string[] {
  const drop = new Set(removed.map((s) => `${s.from}>${s.to}`));
  const cut: SecurityGraph = { ...graph, edges: graph.edges.filter((e) => !drop.has(`${e.from}>${e.to}`)) };
  const reached = bfsFrom(cut, 'internet').distances;
  return listCrownJewels(graph, pins).filter((j) => j !== 'internet' && reached.has(j));
}

const arbExtraEdge = fc.record({ from: fc.nat(), to: fc.nat(), kind: fc.constantFrom(...EDGE_KINDS), weight: fc.integer({ min: 1, max: 10 }) });

describe('blast radius (graph-model.md properties 1 and 5, blast-radius spec)', () => {
  it('property 1: adding an edge never shrinks a blast radius (same nodes, hops not larger, sensitivity not smaller)', () => {
    fc.assert(
      fc.property(arbAnalysisCase, arbExtraEdge, ({ graph }, extra) => {
        const ids = idsOf(graph);
        const added = makeEdge(ids[extra.from % ids.length] as string, ids[extra.to % ids.length] as string, extra.kind, extra.weight, 'certain');
        const bigger: SecurityGraph = { ...graph, edges: [...graph.edges, added] };
        for (const id of ids) {
          const before = blastRadius(graph, id);
          const after = blastRadius(bigger, id);
          const hops = new Map(after.nodes.map((n) => [n.node, n.hops]));
          for (const n of before.nodes) {
            expect(hops.has(n.node), `${id}: ${n.node} still reached`).toBe(true);
            expect(hops.get(n.node) as number).toBeLessThanOrEqual(n.hops);
          }
          expect(after.totalSensitivity).toBeGreaterThanOrEqual(before.totalSensitivity);
        }
      }),
      run,
    );
  });

  it('property 5: the blast radius always contains the direct successors (hops 1), except the node itself', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph }) => {
        const known = new Set(idsOf(graph));
        for (const id of known) {
          const radius = new Map(blastRadius(graph, id).nodes.map((n) => [n.node, n.hops]));
          for (const e of graph.edges) {
            if (e.from !== id || e.to === id || !known.has(e.to)) continue;
            expect(radius.get(e.to), `${id} -> ${e.to}`).toBe(1);
          }
          expect(radius.has(id)).toBe(false);
        }
      }),
      run,
    );
  });

  it('hops equal independently computed shortest distances, and every reached node has a predecessor one hop closer', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph }) => {
        for (const id of idsOf(graph)) {
          const radius = blastRadius(graph, id);
          const expected = bruteDistances(graph, id);
          expected.delete(id);
          expect(new Map(radius.nodes.map((n) => [n.node, n.hops]))).toEqual(expected);
          const hops = new Map(radius.nodes.map((n) => [n.node, n.hops]));
          hops.set(id, 0);
          for (const n of radius.nodes) expect(hops.get(n.via), `${n.node} via ${n.via}`).toBe(n.hops - 1);
        }
      }),
      run,
    );
  });

  it('maxHops: a larger value never shrinks the radius, every node is within it, and the node count equals unlimited', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph }) => {
        const total = graph.nodes.length;
        for (const id of idsOf(graph)) {
          const full = blastRadius(graph, id);
          let previous = new Set<string>();
          for (let h = 1; h <= total; h++) {
            const r = blastRadius(graph, id, { maxHops: h });
            const reached = new Set(r.nodes.map((n) => n.node));
            for (const p of previous) expect(reached.has(p)).toBe(true);
            for (const n of r.nodes) expect(n.hops).toBeLessThanOrEqual(h);
            expect(reached).toEqual(new Set(full.nodes.filter((n) => n.hops <= h).map((n) => n.node)));
            expect(r.truncated).toBe(full.nodes.some((n) => n.hops > h));
            previous = reached;
          }
          const atTotal = blastRadius(graph, id, { maxHops: total });
          expect(atTotal.nodes).toEqual(full.nodes);
          expect(atTotal.truncated).toBe(false);
        }
      }),
      run,
    );
  });

  it('leakSimulation has exactly the radius of blastRadius for a leak subject, and refuses every other node', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const paths = analyze(graph, pins);
        for (const id of idsOf(graph)) {
          if (isLeakSubject(graph, id)) {
            const { subject, reachableFromInternet, internetHops, onAttackPaths, ...radius } = leakSimulation(graph, id, paths, { pins });
            expect(radius).toEqual(blastRadius(graph, id, { pins }));
            expect(subject.id).toBe(id);
            expect(reachableFromInternet).toBe(internetHops !== null);
            expect(onAttackPaths).toEqual(paths.filter((p) => p.nodes.includes(id)).map((p) => p.id));
          } else {
            expect(() => leakSimulation(graph, id, paths)).toThrow();
          }
        }
      }),
      run,
    );
  });
});

describe('choke points (blast-radius spec)', () => {
  it('removing the top choke point never increases the number of paths, and removes exactly the paths it closes', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const before = analyze(graph, pins);
        const [top] = chokePoints(graph, before, { topN: Infinity }).edges;
        if (top === undefined) return;
        const after = analyze(withoutPair(graph, top.from, top.to), pins);
        expect(after.length).toBeLessThanOrEqual(before.length);
        expect([...sequencesOf(after)].every((s) => sequencesOf(before).has(s))).toBe(true);
        const lost = before.filter((p) => !sequencesOf(after).has(p.nodes.join('>'))).map((p) => p.id);
        expect(lost).toEqual(top.closesPaths);
        expect(before.length - after.length).toBe(top.closes);
      }),
      run,
    );
  });

  it('`closes` counted from the path list equals the paths lost when the step (or node) is removed and the analysis re-run', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const before = analyze(graph, pins);
        const ranked = chokePoints(graph, before, { topN: Infinity });
        for (const step of ranked.edges.slice(0, 4)) {
          const after = sequencesOf(analyze(withoutPair(graph, step.from, step.to), pins));
          const lost = before.filter((p) => !after.has(p.nodes.join('>'))).map((p) => p.id);
          expect(lost, `step ${step.from}>${step.to}`).toEqual(step.closesPaths);
        }
        for (const candidate of ranked.nodes.slice(0, 4)) {
          const after = sequencesOf(analyze(withoutNodeEdges(graph, candidate.node), pins));
          // a path that ENDS at the node is lost too; the candidate only counts the paths that pass through it
          const lost = before.filter((p) => p.jewel !== candidate.node && !after.has(p.nodes.join('>'))).map((p) => p.id);
          expect(lost, `node ${candidate.node}`).toEqual(candidate.closesPaths);
        }
      }),
      run,
    );
  });

  it('is deterministic under reordering, and sorted by closes (desc), fix cost (asc), then key', () => {
    fc.assert(
      fc.property(arbAnalysisCase, fc.nat(30), ({ graph, pins }, shift) => {
        const shuffled = reordered(graph, shift);
        const a = chokePoints(graph, analyze(graph, pins), { topN: Infinity });
        const b = chokePoints(shuffled, analyze(shuffled, pins), { topN: Infinity });
        expect(b).toEqual(a);
        a.edges.forEach((e, i) => {
          const next = a.edges[i + 1];
          if (next === undefined) return;
          const order = next.closes - e.closes || e.fixCost - next.fixCost || cmp(`${e.from}>${e.to}>${e.kind}`, `${next.from}>${next.to}>${next.kind}`);
          expect(order, `${e.from}>${e.to} before ${next.from}>${next.to}`).toBeLessThanOrEqual(0);
        });
        a.nodes.forEach((n, i) => {
          const next = a.nodes[i + 1];
          if (next === undefined) return;
          expect(next.closes - n.closes || n.fixCost - next.fixCost || cmp(n.node, next.node)).toBeLessThanOrEqual(0);
        });
        for (const e of a.edges) expect(a.edges[0]!.closes).toBeGreaterThanOrEqual(e.closes);
      }),
      run,
    );
  });
});

// ---------------------------------------------------------------------------
// Minimal fix set: reachability on the FULL graph, optimality against brute force
// ---------------------------------------------------------------------------

interface BruteResult {
  keys: string[];
  cost: number;
  flagged: boolean;
}

/** Cheapest cut by trying every subset of steps (at most 12): cost, then fewest steps, then smallest sorted keys. */
function bruteForceCut(graph: SecurityGraph, pins: string[], required: readonly RequiredAccess[]): BruteResult {
  const collapsed = collapseEdges(graph);
  const ctx = makeFixCostContext(graph);
  const requiredKeys = new Set(required.map((r) => edgeKey(r)));
  const steps = [...collapsed.out.values()].flat().map((s) => ({
    from: s.from,
    to: s.to,
    key: `${s.from}>${s.to}>${s.primary.kind}`,
    cost: stepFixCost(s.edges, ctx).cost,
    required: s.edges.some((e) => requiredKeys.has(edgeKey(e))),
  }));
  const jewels = listCrownJewels(graph, pins).filter((j) => j !== 'internet');
  const better = (a: BruteResult, b: BruteResult): boolean => {
    if (a.cost !== b.cost) return a.cost < b.cost;
    if (a.keys.length !== b.keys.length) return a.keys.length < b.keys.length;
    for (let i = 0; i < a.keys.length; i++) if (a.keys[i] !== b.keys[i]) return cmp(a.keys[i] as string, b.keys[i] as string) < 0;
    return false;
  };
  const search = (allowRequired: boolean): BruteResult | undefined => {
    let best: BruteResult | undefined;
    for (let mask = 0; mask < 1 << steps.length; mask++) {
      const chosen = steps.filter((_, i) => (mask >> i) & 1);
      if (!allowRequired && chosen.some((s) => s.required)) continue;
      const reached = bfsFrom({ ...graph, edges: graph.edges.filter((e) => !chosen.some((s) => s.from === e.from && s.to === e.to)) }, 'internet').distances;
      if (jewels.some((j) => reached.has(j))) continue;
      const candidate: BruteResult = { keys: chosen.map((s) => s.key).sort(cmp), cost: chosen.reduce((sum, s) => sum + s.cost, 0), flagged: allowRequired };
      if (best === undefined || better(candidate, best)) best = candidate;
    }
    return best;
  };
  return search(false) ?? (search(true) as BruteResult);
}

const arbRequired = (graph: SecurityGraph) =>
  fc.array(fc.nat(), { maxLength: 3 }).map((picks): RequiredAccess[] =>
    graph.edges.length === 0 ? [] : picks.map((p) => graph.edges[p % graph.edges.length] as Edge).map((e) => ({ from: e.from, to: e.to, kind: e.kind })),
  );
const arbFixInput = arbFixCase.chain((c) => arbRequired(c.graph).map((required) => ({ ...c, required })));

describe('minimal fix set (blast-radius spec)', () => {
  it('after removing the set, BFS on the full graph reaches no crown jewel, and flow equals cost', () => {
    fc.assert(
      fc.property(arbFixInput, ({ graph, pins, required }) => {
        const result = minimalFixSet(graph, { pins, requiredAccess: required });
        expect(reachableJewels(graph, result.steps, pins)).toEqual([]);
        expect(result.flow).toBe(result.cost);
        expect(result.cost).toBe(result.steps.reduce((sum, s) => sum + s.fixCost, 0));
        expect(result.steps.map((s) => `${s.from}>${s.to}>${s.kind}`)).toEqual([...result.steps.map((s) => `${s.from}>${s.to}>${s.kind}`)].sort(cmp));
      }),
      run,
    );
  });

  it('it also holds on the larger attack-path graphs (up to 28 edges)', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const result = minimalFixSet(graph, { pins });
        expect(reachableJewels(graph, result.steps, pins)).toEqual([]);
        expect(result.flow).toBe(result.cost);
      }),
      { numRuns: 100 },
    );
  });

  it('its cost equals the brute-force minimum, no other cut is cheaper, and the tie-break is the brute-force choice', () => {
    fc.assert(
      fc.property(arbFixInput, ({ graph, pins, required }) => {
        const result = minimalFixSet(graph, { pins, requiredAccess: required });
        const brute = bruteForceCut(graph, pins, required);
        expect(result.steps.map((s) => `${s.from}>${s.to}>${s.kind}`)).toEqual(brute.keys);
        expect(result.cost).toBe(brute.cost);
        expect(result.removesRequiredAccess).toBe(brute.flagged);
      }),
      run,
    );
  });

  it('never cuts a step that holds required access, unless no cut avoids it (then it says so)', () => {
    fc.assert(
      fc.property(arbFixInput, ({ graph, pins, required }) => {
        const result = minimalFixSet(graph, { pins, requiredAccess: required });
        const requiredKeys = new Set(required.map((r) => edgeKey(r)));
        const touchesRequired = result.steps.some((s) => s.edgeIds.some((id) => requiredKeys.has(id)));
        if (!result.removesRequiredAccess) expect(touchesRequired).toBe(false);
        else expect(touchesRequired).toBe(true);
      }),
      run,
    );
  });

  it('is minimal: dropping any one step of the set re-opens a route to a jewel', () => {
    fc.assert(
      fc.property(arbFixInput, ({ graph, pins, required }) => {
        const result = minimalFixSet(graph, { pins, requiredAccess: required });
        for (const dropped of result.steps) {
          const rest = result.steps.filter((s) => s !== dropped);
          expect(reachableJewels(graph, rest, pins).length, `${dropped.from}>${dropped.to}`).toBeGreaterThan(0);
        }
      }),
      run,
    );
  });

  it('is deterministic under reordering of nodes and edges', () => {
    fc.assert(
      fc.property(arbFixInput, fc.nat(30), ({ graph, pins, required }, shift) => {
        const shuffled = reordered(graph, shift);
        expect(minimalFixSet(shuffled, { pins, requiredAccess: required })).toEqual(minimalFixSet(graph, { pins, requiredAccess: required }));
      }),
      run,
    );
  });

  it('blast radius, leak simulation and the fix set are deterministic under reordering', () => {
    fc.assert(
      fc.property(arbAnalysisCase, fc.nat(30), ({ graph, pins }, shift) => {
        const shuffled = reordered(graph, shift);
        for (const id of idsOf(graph)) {
          expect(blastRadius(shuffled, id, { pins })).toEqual(blastRadius(graph, id, { pins }));
          if (isLeakSubject(graph, id)) expect(leakSimulation(shuffled, id, [], { pins })).toEqual(leakSimulation(graph, id, [], { pins }));
        }
      }),
      run,
    );
  });
});
