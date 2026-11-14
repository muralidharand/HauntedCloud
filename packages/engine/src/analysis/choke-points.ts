/**
 * Choke points: the edges (steps) and nodes whose removal closes the most current attack paths,
 * ranked, with the cheapest fix winning ties (.kiro/steering/graph-model.md, "Analysis definitions").
 *
 * - The candidate edge is a Step: all parallel edges between one node pair, keyed `from>to>primaryKind`,
 *   costed at the max of its kinds (fix-cost.ts). Closing the step removes every parallel edge.
 * - A path is closed by a step when it passes through that node pair, and by a node when the node is
 *   one of its interior nodes (`internet` and the path's own jewel are never candidates).
 * - The count uses the listed attack paths directly (no re-search per candidate).
 *
 * Pure and deterministic. Never mutates its input. No Node-only APIs.
 */
import { GraphBuildError } from '../graph/errors';
import { compareStrings } from '../graph/ids';
import type { Node, SecurityGraph } from '../graph/model';
import { edgeKey } from '../graph/serialize';
import { collapseEdges, type CollapsedStep } from './collapse';
import { stepFixCost, makeFixCostContext, type FixCostContext, type FixEstimate } from './fix-cost';
import { stepKey, type ChokeNode, type ChokePoints, type ChokeStep, type MinimalFixSet } from './fix-types';
import type { AttackPath } from './types';

export interface ChokePointOptions {
  /** Entries kept per list (positive integer or Infinity). Default 5. */
  topN?: number;
  /** Overrides `topN` for the edge list. */
  topEdges?: number;
  /** Overrides `topN` for the node list. */
  topNodes?: number;
  /** Drop candidates that close fewer paths than this (integer >= 1). Default 1. */
  minCloses?: number;
}

export const DEFAULT_CHOKE_TOP_N = 5;

/** "closes X of Y paths" (the wording of the requirements). */
export const closesLabel = (closes: number, of: number): string => `closes ${closes} of ${of} paths`;

function checkCount(name: string, value: number, allowInfinity: boolean): void {
  const ok = (allowInfinity && value === Number.POSITIVE_INFINITY) || (Number.isInteger(value) && value >= 1);
  if (!ok) throw new GraphBuildError('INVALID_RESOURCE', `invalid choke point option ${name}: ${String(value)} (expected a positive integer${allowInfinity ? ' or Infinity' : ''})`);
}

/** A step as a fix candidate with its cost; `closesPaths` and `of` are filled by the caller. */
export function describeStep(step: CollapsedStep, ctx: FixCostContext, closesPaths: readonly string[], of: number): ChokeStep {
  const estimate: FixEstimate = stepFixCost(step.edges, ctx);
  return {
    from: step.from,
    to: step.to,
    kind: step.primary.kind,
    kinds: step.edges.map((e) => e.kind),
    edgeIds: step.edges.map((e) => edgeKey(e)),
    evidence: step.primary.evidence,
    closesPaths: [...closesPaths],
    closes: closesPaths.length,
    of,
    label: closesLabel(closesPaths.length, of),
    fixCost: estimate.cost,
    rule: estimate.rule,
    fix: estimate.fix,
    reason: estimate.reason,
  };
}

/** The costlier estimate; on a tie the lower rule id in code-unit order. */
const costlier = (a: FixEstimate, b: FixEstimate): FixEstimate => (b.cost > a.cost || (b.cost === a.cost && compareStrings(b.rule, a.rule) < 0) ? b : a);

export function chokePoints(graph: SecurityGraph, attackPaths: readonly AttackPath[], options: ChokePointOptions = {}): ChokePoints {
  const topN = options.topN ?? DEFAULT_CHOKE_TOP_N;
  const topEdges = options.topEdges ?? topN;
  const topNodes = options.topNodes ?? topN;
  const minCloses = options.minCloses ?? 1;
  checkCount('topN', topN, true);
  checkCount('topEdges', topEdges, true);
  checkCount('topNodes', topNodes, true);
  checkCount('minCloses', minCloses, false);

  const total = attackPaths.length;
  const collapsed = collapseEdges(graph);
  const ctx = makeFixCostContext(graph);
  const nodes: ReadonlyMap<string, Node> = new Map(graph.nodes.map((n) => [n.id, n]));
  const order = new Map(attackPaths.map((p, i) => [p.id, i]));
  const byOrder = (a: string, b: string): number => (order.get(a) as number) - (order.get(b) as number);

  const stepPaths = new Map<string, { from: string; to: string; paths: Set<string> }>();
  const nodePaths = new Map<string, { paths: Set<string>; steps: Set<string> }>();
  for (const path of attackPaths) {
    path.steps.forEach((step, i) => {
      const key = stepKey(step);
      const entry = stepPaths.get(key) ?? { from: step.from, to: step.to, paths: new Set<string>() };
      entry.paths.add(path.id);
      stepPaths.set(key, entry);
      // Interior nodes only: nodes[0] is `internet`, the last node is the path's own jewel.
      if (i > 0) {
        const interior = path.nodes[i] as string;
        const n = nodePaths.get(interior) ?? { paths: new Set<string>(), steps: new Set<string>() };
        n.paths.add(path.id);
        n.steps.add(stepKey(path.steps[i - 1] as typeof step));
        n.steps.add(key);
        nodePaths.set(interior, n);
      }
    });
  }

  const stepCandidates = new Map<string, ChokeStep>();
  for (const [key, entry] of stepPaths) {
    const step = collapsed.step(entry.from, entry.to);
    if (step === undefined) throw new Error(`internal error: attack path step ${key} is not an edge of the graph`);
    stepCandidates.set(key, describeStep(step, ctx, [...entry.paths].sort(byOrder), total));
  }

  const edges = [...stepCandidates.entries()]
    .filter(([, c]) => c.closes >= minCloses)
    .sort(([ka, a], [kb, b]) => b.closes - a.closes || a.fixCost - b.fixCost || compareStrings(ka, kb))
    .map(([, c]) => c)
    .slice(0, topEdges === Number.POSITIVE_INFINITY ? undefined : topEdges);

  const nodeCandidates: ChokeNode[] = [];
  for (const [id, entry] of nodePaths) {
    const node = nodes.get(id);
    if (node === undefined) throw new Error(`internal error: attack path node ${id} is not a node of the graph`);
    const incident = [...entry.steps].map((k) => stepCandidates.get(k) as ChokeStep);
    const worst = incident
      .map((s): FixEstimate => ({ cost: s.fixCost, rule: s.rule, fix: s.fix, reason: s.reason }))
      .reduce(costlier);
    const closesPaths = [...entry.paths].sort(byOrder);
    nodeCandidates.push({
      node: id,
      type: node.type,
      closesPaths,
      closes: closesPaths.length,
      of: total,
      label: closesLabel(closesPaths.length, total),
      fixCost: worst.cost,
      rule: worst.rule,
      fix: worst.fix,
      reason: worst.reason,
    });
  }
  const nodeList = nodeCandidates
    .filter((c) => c.closes >= minCloses)
    .sort((a, b) => b.closes - a.closes || a.fixCost - b.fixCost || compareStrings(a.node, b.node))
    .slice(0, topNodes === Number.POSITIVE_INFINITY ? undefined : topNodes);

  return { edges, nodes: nodeList, totalPaths: total };
}

/**
 * Fill `closesPaths`, `closes`, `of` and `label` of the minimal fix set steps from the listed attack
 * paths. The cut itself (min-cut.ts) does not depend on the paths, so the k limit never affects it.
 */
export function annotateFixSet(fixSet: MinimalFixSet, attackPaths: readonly AttackPath[]): MinimalFixSet {
  const total = attackPaths.length;
  return {
    ...fixSet,
    steps: fixSet.steps.map((step) => {
      const closesPaths = attackPaths.filter((p) => p.steps.some((s) => s.from === step.from && s.to === step.to)).map((p) => p.id);
      return { ...step, closesPaths, closes: closesPaths.length, of: total, label: closesLabel(closesPaths.length, total) };
    }),
  };
}
