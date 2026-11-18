/**
 * Parallel edge collapse (.kiro/steering/risk-scoring.md, "Parallel edge collapse").
 * Edges with the same (from, to) and different kinds form ONE step. The step's primary edge is the
 * first in (effective weight, kind) order; its weight is the search weight. Path existence is unchanged.
 *
 * Pure and deterministic. No Node-only APIs.
 */
import { compareStrings } from '../graph/ids';
import type { Edge, SecurityGraph } from '../graph/model';
import { CONDITIONAL_PENALTY } from '../scoring/constants';
import type { EdgeDetail } from './types';

/** Ranking weight of an edge: the stored weight, plus the penalty when the edge is conditional. */
export function effectiveWeight(edge: Edge): number {
  return edge.weight + (edge.confidence === 'conditional' ? CONDITIONAL_PENALTY : 0);
}

/** The listed form of an edge (stored weight, never the effective weight). */
export function edgeDetail(edge: Edge): EdgeDetail {
  return {
    kind: edge.kind,
    technique: edge.technique,
    weight: edge.weight,
    confidence: edge.confidence,
    evidence: edge.evidence,
    logged: edge.logged,
  };
}

/**
 * Detection value of a step (detection-coverage.md): the LEAST-logged value of its edges, because
 * the attacker picks the quietest kind. `false` if any edge is `false`, else `null` if any is
 * `null`, else `true`. Independent of edge order.
 */
export function stepLogged(edges: readonly { logged: boolean | null }[]): boolean | null {
  if (edges.some((e) => e.logged === false)) return false;
  if (edges.some((e) => e.logged === null)) return null;
  return true;
}

export interface CollapsedStep {
  from: string;
  to: string;
  /** Sorted by (effective weight, kind); never empty. */
  edges: readonly Edge[];
  /** `edges[0]`. */
  primary: Edge;
  /** Effective weight of the primary edge: the minimum over the step's edges. */
  searchWeight: number;
  /** `certain` if ANY edge of the step is `certain`. */
  confidence: 'certain' | 'conditional';
}

export interface CollapsedGraph {
  /** Node ids, sorted. */
  nodes: readonly string[];
  /** Successor steps of each node, sorted by `to`. Nodes without successors are absent. */
  out: ReadonlyMap<string, readonly CollapsedStep[]>;
  step(from: string, to: string): CollapsedStep | undefined;
}

function compareEdges(a: Edge, b: Edge): number {
  return effectiveWeight(a) - effectiveWeight(b) || compareStrings(a.kind, b.kind);
}

/**
 * Collapse the edges of a graph. Self-loops are dropped (a simple path never uses them) and edges
 * whose endpoints are not nodes of the graph are ignored.
 */
export function collapseEdges(graph: SecurityGraph): CollapsedGraph {
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const grouped = new Map<string, Map<string, Edge[]>>();
  for (const edge of graph.edges) {
    if (edge.from === edge.to || !nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
    const byTarget = grouped.get(edge.from) ?? new Map<string, Edge[]>();
    const list = byTarget.get(edge.to) ?? [];
    list.push(edge);
    byTarget.set(edge.to, list);
    grouped.set(edge.from, byTarget);
  }

  const steps = new Map<string, Map<string, CollapsedStep>>();
  const out = new Map<string, readonly CollapsedStep[]>();
  for (const from of [...grouped.keys()].sort(compareStrings)) {
    const byTarget = grouped.get(from) as Map<string, Edge[]>;
    const list: CollapsedStep[] = [];
    const lookup = new Map<string, CollapsedStep>();
    for (const to of [...byTarget.keys()].sort(compareStrings)) {
      const edges = [...(byTarget.get(to) as Edge[])].sort(compareEdges);
      const primary = edges[0] as Edge;
      const step: CollapsedStep = {
        from,
        to,
        edges,
        primary,
        searchWeight: effectiveWeight(primary),
        confidence: edges.some((e) => e.confidence === 'certain') ? 'certain' : 'conditional',
      };
      list.push(step);
      lookup.set(to, step);
    }
    out.set(from, list);
    steps.set(from, lookup);
  }

  return {
    nodes: [...nodeIds].sort(compareStrings),
    out,
    step: (from, to) => steps.get(from)?.get(to),
  };
}
