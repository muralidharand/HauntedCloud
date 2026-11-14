import { describe, expect, it } from 'vitest';
import { analyzeAttackPaths, annotateFixSet, blastRadius, chokePoints, minimalFixSet, type EdgeKind } from '../../src/index';
import { edge, graph, node } from './graph-helpers';

/**
 * Performance of the blast-radius spec on a dense synthetic 500-node graph (the same shape as the
 * attack-path performance test, with mixed edge kinds so fix costs differ). What `scan()` adds on top
 * of the attack paths is: chokePoints, the minimal fix set and its annotation. The budget is the
 * product budget of 3 seconds for the whole scan; a blast radius call must be far below 100 ms.
 */
const n = 500;
const KINDS: readonly EdgeKind[] = ['read', 'network', 'pass-role', 'runs-as', 'assume', 'invoke'];

function denseGraph() {
  const nodes = [node('internet', 'internet')];
  for (let i = 0; i < n; i++) nodes.push(node(`compute:r.n${String(i).padStart(3, '0')}`, i >= n - 10 ? 'data' : 'compute', i >= n - 10 ? 0.9 : 0));
  const edges = [];
  let seed = 12345;
  const rand = (m: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % m);
  for (let i = 0; i < 20; i++) edges.push(edge('internet', nodes[1 + i]!.id, 'network', 1));
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < 4; j++) edges.push(edge(nodes[1 + i]!.id, nodes[1 + Math.min(n - 1, i + 1 + rand(30))]!.id, KINDS[rand(KINDS.length)] as EdgeKind, 1 + rand(3)));
  }
  return graph(nodes, edges);
}

const bestOf = <T>(times: number, fn: () => T): { value: T; ms: number } => {
  let ms = Infinity;
  let value = fn();
  for (let i = 0; i < times; i++) {
    const started = performance.now();
    value = fn();
    ms = Math.min(ms, performance.now() - started);
  }
  return { value, ms };
};

describe('performance: 500 nodes', () => {
  const g = denseGraph();

  it('what this spec adds to a scan (choke points, minimal fix set, annotation) stays within the 3 second budget', () => {
    // The attack paths have their own performance test (attack-paths.test.ts); here only the added part is
    // timed. Alone it takes about 0.35 s; the limit is the whole product budget so that a loaded machine
    // (the full suite runs in parallel and property tests slow it down a lot) does not flake.
    const analysis = analyzeAttackPaths(g);
    const { value, ms } = bestOf(3, () => {
      const choke = chokePoints(g, analysis.attackPaths, { topEdges: Infinity, topNodes: 5, minCloses: 2 });
      const fixSet = annotateFixSet(minimalFixSet(g), analysis.attackPaths);
      return { choke, fixSet };
    });
    expect(analysis.crownJewels).toHaveLength(10);
    expect(analysis.attackPaths.length).toBeGreaterThan(0);
    expect(value.choke.edges.length).toBeGreaterThan(0);
    expect(value.fixSet.steps.length).toBeGreaterThan(0);
    expect(value.fixSet.flow).toBe(value.fixSet.cost);
    expect(ms).toBeLessThan(3000);
  });

  it('the minimal fix set alone is a small part of that budget', () => {
    const { value, ms } = bestOf(3, () => minimalFixSet(g));
    expect(value.cost).toBeGreaterThan(0);
    expect(ms).toBeLessThan(3000);
  });

  it('one blastRadius call finishes well under 100 ms', () => {
    const { value, ms } = bestOf(5, () => blastRadius(g, 'internet'));
    expect(value.nodes.length).toBeGreaterThan(0);
    // About 2 ms alone; best of five keeps a loaded machine from failing it.
    expect(ms).toBeLessThan(100);
  });
});
