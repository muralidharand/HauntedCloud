/**
 * Basic graph facts: entry points, crown jewels and hop distances.
 * Definitions are exactly those in .kiro/steering/graph-model.md ("Analysis definitions").
 * The ONLY place they are implemented; attack-paths, blast-radius and the web app reuse them.
 *
 * Pure and deterministic. No Node-only APIs.
 */
import { INTERNET_ID, compareStrings } from '../graph/ids';
import type { SecurityGraph } from '../graph/model';
import { CROWN_JEWEL_THRESHOLD } from '../graph/sensitivity';

/**
 * Entry points: every node with an incoming edge from `internet`, of any edge kind, whatever
 * its node type. Sorted by node id (code-unit order), without duplicates. `internet` itself
 * is never an entry point.
 */
export function listEntryPoints(graph: SecurityGraph): string[] {
  const decoys = decoyIds(graph);
  const found = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.from === INTERNET_ID && edge.to !== INTERNET_ID && !decoys.has(edge.to)) found.add(edge.to);
  }
  return [...found].sort(compareStrings);
}

/** Ids of the decoy nodes (`Node.decoy`), the one place the flag is read. */
export function decoyIds(graph: SecurityGraph): ReadonlySet<string> {
  return new Set(graph.nodes.filter((n) => n.decoy === true).map((n) => n.id));
}

/**
 * The graph without its decoy nodes and the edges that touch them (the same object when there is no decoy).
 * Reachability counts, blast radius and every analysis over real nodes read this view.
 */
export function withoutDecoys(graph: SecurityGraph): SecurityGraph {
  const decoys = decoyIds(graph);
  if (decoys.size === 0) return graph;
  return {
    ...graph,
    nodes: graph.nodes.filter((n) => !decoys.has(n.id)),
    edges: graph.edges.filter((e) => !decoys.has(e.from) && !decoys.has(e.to)),
  };
}

/**
 * Crown jewels: `data` or `secret` nodes with sensitivity >= CROWN_JEWEL_THRESHOLD, plus the
 * pinned node ids that exist in the graph (any node type). Sorted, without duplicates.
 * `pins` are node ids (for example `ScanResult.crownJewelPins`); ids not in the graph are ignored.
 */
export function listCrownJewels(graph: SecurityGraph, pins: readonly string[] = []): string[] {
  const found = new Set<string>();
  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (node.decoy === true) continue; // a decoy is never a crown jewel, not even pinned
    ids.add(node.id);
    if ((node.type === 'data' || node.type === 'secret') && node.sensitivity >= CROWN_JEWEL_THRESHOLD) found.add(node.id);
  }
  for (const pin of pins) if (ids.has(pin)) found.add(pin);
  return [...found].sort(compareStrings);
}

/** Result of one breadth-first search from a start node. */
export interface Reach {
  /** Fewest-edge distance from the start; the start is 0; unreachable nodes are absent. */
  readonly distances: ReadonlyMap<string, number>;
  /** Predecessor on a fewest-edge route (the smallest id among tied predecessors); absent for the start. */
  readonly via: ReadonlyMap<string, string>;
  /** True when `maxHops` stopped the search while a node beyond it was still reachable. */
  readonly truncated: boolean;
}

/**
 * The one breadth-first search of the engine (hop distances and blast radius both use it).
 * Follows edge direction over all edges (certain and conditional, any kind); edges with an endpoint
 * that is not a node of the graph are ignored. `maxHops` (default: unlimited) keeps only nodes at
 * distance <= maxHops. Each frontier is expanded in id order, so `via` is deterministic: the first
 * node of the previous level (smallest id) that has an edge to a node is its predecessor.
 * If `start` is not a node of the graph the result is empty.
 */
export function bfsFrom(graph: SecurityGraph, start: string, maxHops: number = Number.POSITIVE_INFINITY): Reach {
  const distances = new Map<string, number>();
  const via = new Map<string, string>();
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  if (!nodeIds.has(start)) return { distances, via, truncated: false };

  const successors = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
    const list = successors.get(edge.from);
    if (list) list.push(edge.to);
    else successors.set(edge.from, [edge.to]);
  }

  distances.set(start, 0);
  let frontier = [start];
  let truncated = false;
  for (let depth = 1; frontier.length > 0; depth++) {
    if (depth > maxHops) {
      truncated = frontier.some((id) => (successors.get(id) ?? []).some((to) => !distances.has(to)));
      break;
    }
    const next: string[] = [];
    for (const id of frontier) {
      for (const to of successors.get(id) ?? []) {
        if (!distances.has(to)) {
          distances.set(to, depth);
          via.set(to, id);
          next.push(to);
        }
      }
    }
    frontier = next.sort(compareStrings);
  }
  return { distances, via, truncated };
}

/**
 * Hop distance: the number of edges on the fewest-edge route from `from` (default `internet`)
 * to each node, following edge direction, over all edges (certain and conditional, any kind).
 * The start node is 0. Unreachable nodes are absent from the map. If `from` is not a node
 * of the graph the map is empty.
 */
export function hopDistances(graph: SecurityGraph, from: string = INTERNET_ID): ReadonlyMap<string, number> {
  return bfsFrom(withoutDecoys(graph), from).distances;
}
