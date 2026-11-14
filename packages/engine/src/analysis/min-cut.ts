/**
 * Minimal fix set: the cheapest set of steps whose removal leaves NO route from `internet` to any
 * crown jewel, over the WHOLE graph (not only the listed top-k attack paths).
 * Definition: .kiro/steering/graph-model.md ("Minimal fix set") and haunted-houses.md.
 *
 * Method: max-flow / min-cut (Dinic, integer capacities) on the collapsed graph.
 *  - source = `internet`; one arc per step (all parallel edges of a node pair) with capacity = the
 *    step's fix cost; a virtual sink joined to every crown jewel with unlimited capacity.
 *  - Capacity is scaled to `cost * M + 1` (M = relevant step count + 1), so the minimum cut has the
 *    lowest total cost first and the fewest steps second (`cost = floor(value / M)`, `count = value mod M`).
 *  - Tie-break "smallest sorted `from>to>kind` list": only saturated steps can be in a minimum cut.
 *    Walking them in key order, a step is forced into the cut when some minimum cut contains it
 *    together with the earlier decisions (one more max-flow each), else it is forced out.
 *
 * Pure and deterministic. Never mutates its input. No Node-only APIs.
 */
import { INTERNET_ID, compareStrings } from '../graph/ids';
import type { RequiredAccess, SecurityGraph } from '../graph/model';
import { edgeKey } from '../graph/serialize';
import { listCrownJewels } from './basics';
import { describeStep } from './choke-points';
import { collapseEdges, type CollapsedStep } from './collapse';
import { makeFixCostContext, stepFixCost } from './fix-cost';
import { stepKey, type MinimalFixSet } from './fix-types';

export interface MinimalFixSetOptions {
  /** Pinned crown jewels (node ids), as in `scan()` (`crownJewelPins`). */
  pins?: readonly string[];
  /**
   * Access the workloads need (node ids, as in `ScanResult.requiredAccess`). A step that holds one of
   * these edges is never cut, unless no cut avoids them (then `removesRequiredAccess` is true).
   */
  requiredAccess?: readonly RequiredAccess[];
}

interface Arc {
  from: number;
  to: number;
  cap: number;
}

/** Dinic max-flow. Returns the flow value and the residual capacity of every arc (forward arcs at even indexes). */
function maxFlow(nodeCount: number, arcs: readonly Arc[], source: number, sink: number): { value: number; residual: number[] } {
  const m = arcs.length * 2;
  const to = new Array<number>(m);
  const cap = new Array<number>(m);
  const head = new Array<number>(nodeCount).fill(-1);
  const next = new Array<number>(m);
  arcs.forEach((arc, i) => {
    to[2 * i] = arc.to;
    cap[2 * i] = arc.cap;
    next[2 * i] = head[arc.from] as number;
    head[arc.from] = 2 * i;
    to[2 * i + 1] = arc.from;
    cap[2 * i + 1] = 0;
    next[2 * i + 1] = head[arc.to] as number;
    head[arc.to] = 2 * i + 1;
  });

  const level = new Array<number>(nodeCount);
  const cursor = new Array<number>(nodeCount);
  const buildLevels = (): boolean => {
    level.fill(-1);
    level[source] = 0;
    const queue = [source];
    for (let qi = 0; qi < queue.length; qi++) {
      const u = queue[qi] as number;
      for (let e = head[u] as number; e !== -1; e = next[e] as number) {
        const v = to[e] as number;
        if ((cap[e] as number) > 0 && level[v] === -1) {
          level[v] = (level[u] as number) + 1;
          queue.push(v);
        }
      }
    }
    return (level[sink] as number) !== -1;
  };
  const push = (u: number, limit: number): number => {
    if (u === sink) return limit;
    for (; (cursor[u] as number) !== -1; cursor[u] = next[cursor[u] as number] as number) {
      const e = cursor[u] as number;
      const v = to[e] as number;
      if ((cap[e] as number) > 0 && level[v] === (level[u] as number) + 1) {
        const pushed = push(v, Math.min(limit, cap[e] as number));
        if (pushed > 0) {
          cap[e] = (cap[e] as number) - pushed;
          cap[e ^ 1] = (cap[e ^ 1] as number) + pushed;
          return pushed;
        }
      }
    }
    return 0;
  };

  let value = 0;
  while (buildLevels()) {
    for (let i = 0; i < nodeCount; i++) cursor[i] = head[i] as number;
    for (let pushed = push(source, Number.MAX_SAFE_INTEGER); pushed > 0; pushed = push(source, Number.MAX_SAFE_INTEGER)) value += pushed;
  }
  return { value, residual: cap };
}

/** Steps on some route from `internet` to a jewel: their tail is reachable from the source and their head reaches a jewel. */
function relevantSteps(collapsed: ReturnType<typeof collapseEdges>, jewels: ReadonlySet<string>): CollapsedStep[] {
  const forward = new Set<string>([INTERNET_ID]);
  const stack = [INTERNET_ID];
  const incoming = new Map<string, string[]>();
  for (const steps of collapsed.out.values()) for (const s of steps) (incoming.get(s.to) ?? incoming.set(s.to, []).get(s.to)!).push(s.from);
  while (stack.length > 0) {
    const u = stack.pop() as string;
    for (const s of collapsed.out.get(u) ?? []) {
      if (!forward.has(s.to)) {
        forward.add(s.to);
        stack.push(s.to);
      }
    }
  }
  const backward = new Set<string>(jewels);
  const queue = [...jewels];
  while (queue.length > 0) {
    const v = queue.pop() as string;
    for (const from of incoming.get(v) ?? []) {
      if (!backward.has(from)) {
        backward.add(from);
        queue.push(from);
      }
    }
  }
  const found: CollapsedStep[] = [];
  for (const steps of collapsed.out.values()) for (const s of steps) if (forward.has(s.from) && backward.has(s.to)) found.push(s);
  return found;
}

const EMPTY: MinimalFixSet = { steps: [], cost: 0, flow: 0, removesRequiredAccess: false };

export function minimalFixSet(graph: SecurityGraph, options: MinimalFixSetOptions = {}): MinimalFixSet {
  const jewels = new Set(listCrownJewels(graph, options.pins ?? []));
  jewels.delete(INTERNET_ID);
  if (jewels.size === 0 || !graph.nodes.some((n) => n.id === INTERNET_ID)) return EMPTY;

  const collapsed = collapseEdges(graph);
  const ctx = makeFixCostContext(graph);
  const steps = relevantSteps(collapsed, jewels).sort((a, b) => compareStrings(stepKey({ from: a.from, to: a.to, kind: a.primary.kind }), stepKey({ from: b.from, to: b.to, kind: b.primary.kind })));
  if (steps.length === 0) return EMPTY;

  const M = steps.length + 1;
  const cost = steps.map((s) => stepFixCost(s.edges, ctx).cost);
  const base = cost.map((c) => c * M + 1);
  const INF = base.reduce((a, b) => a + b, 0) + 1;

  // Node numbering: every node that appears in a relevant step, plus the sink.
  const index = new Map<string, number>();
  const idOf = (id: string): number => index.get(id) ?? index.set(id, index.size).get(id)!;
  idOf(INTERNET_ID);
  for (const s of steps) {
    idOf(s.from);
    idOf(s.to);
  }
  const jewelList = [...jewels].filter((j) => index.has(j)).sort(compareStrings);
  const sink = index.size;
  const nodeCount = index.size + 1;

  /** Capacity of each step in a run: 0 = forced into the cut, INF = forced out, else the base capacity. */
  const run = (forced: ReadonlySet<number>, banned: ReadonlySet<number>): { value: number; residual: number[] } => {
    const arcs: Arc[] = steps.map((s, i) => ({ from: index.get(s.from) as number, to: index.get(s.to) as number, cap: forced.has(i) ? 0 : banned.has(i) ? INF : (base[i] as number) }));
    for (const j of jewelList) arcs.push({ from: index.get(j) as number, to: sink, cap: INF });
    return maxFlow(nodeCount, arcs, index.get(INTERNET_ID) as number, sink);
  };

  // Required access: a step holding a required edge is never cut (capacity INF). When no cut avoids
  // them the flow reaches INF; then the cheapest cut is computed as if nothing were required and the
  // result says so.
  const required = new Set((options.requiredAccess ?? []).map((r) => edgeKey(r)));
  const requiredSteps = new Set<number>();
  steps.forEach((s, i) => {
    if (s.edges.some((e) => required.has(edgeKey(e)))) requiredSteps.add(i);
  });
  let removesRequiredAccess = false;
  let banned = new Set<number>(requiredSteps);
  let first = run(new Set(), banned);
  if (first.value >= INF) {
    removesRequiredAccess = true;
    banned = new Set<number>();
    first = run(new Set(), banned);
  }
  const best = first.value;
  if (best === 0) return EMPTY;
  const wanted = best % M;

  const candidates = steps.map((_, i) => i).filter((i) => first.residual[2 * i] === 0);
  const forced = new Set<number>();
  let forcedCap = 0;
  for (const i of candidates) {
    if (forced.size === wanted) break;
    const trial = new Set(forced).add(i);
    const value = forcedCap + (base[i] as number) + run(trial, banned).value;
    if (value === best) {
      forced.add(i);
      forcedCap += base[i] as number;
    } else {
      banned = new Set(banned).add(i);
    }
  }

  const chosen = [...forced].sort((a, b) => a - b).map((i) => steps[i] as CollapsedStep);
  const totalCost = [...forced].reduce((sum, i) => sum + (cost[i] as number), 0);
  const flow = Math.floor(best / M);
  if (forced.size !== wanted || totalCost !== flow) {
    throw new Error(`internal error: minimal fix set has ${forced.size} steps and cost ${totalCost}, expected ${wanted} steps and flow ${flow}`);
  }
  assertCut(collapsed, jewels, new Set(chosen.map((s) => `${s.from}>${s.to}`)));

  return { steps: chosen.map((s) => describeStep(s, ctx, [], 0)), cost: totalCost, flow, removesRequiredAccess };
}

/** Internal check: with the chosen steps removed no crown jewel is reachable from `internet`. */
function assertCut(collapsed: ReturnType<typeof collapseEdges>, jewels: ReadonlySet<string>, removed: ReadonlySet<string>): void {
  const seen = new Set<string>([INTERNET_ID]);
  const stack = [INTERNET_ID];
  while (stack.length > 0) {
    const u = stack.pop() as string;
    for (const s of collapsed.out.get(u) ?? []) {
      if (removed.has(`${s.from}>${s.to}`) || seen.has(s.to)) continue;
      seen.add(s.to);
      stack.push(s.to);
    }
  }
  for (const j of jewels) if (seen.has(j)) throw new Error(`internal error: the minimal fix set leaves a route to ${j}`);
}
