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
  const found = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.from === INTERNET_ID && edge.to !== INTERNET_ID) found.add(edge.to);
  }
  return [...found].sort(compareStrings);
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
    ids.add(node.id);
    if ((node.type === 'data' || node.type === 'secret') && node.sensitivity >= CROWN_JEWEL_THRESHOLD) found.add(node.id);
  }
  for (const pin of pins) if (ids.has(pin)) found.add(pin);
  return [...found].sort(compareStrings);
}

/**
 * Hop distance: the number of edges on the fewest-edge route from `from` (default `internet`)
 * to each node, following edge direction, over all edges (certain and conditional, any kind).
 * The start node is 0. Unreachable nodes are absent from the map. If `from` is not a node
 * of the graph the map is empty.
 */
export function hopDistances(graph: SecurityGraph, from: string = INTERNET_ID): ReadonlyMap<string, number> {
  const distances = new Map<string, number>();
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  if (!nodeIds.has(from)) return distances;

  const successors = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
    const list = successors.get(edge.from);
    if (list) list.push(edge.to);
    else successors.set(edge.from, [edge.to]);
  }

  distances.set(from, 0);
  let frontier = [from];
  for (let depth = 1; frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const to of successors.get(id) ?? []) {
        if (!distances.has(to)) {
          distances.set(to, depth);
          next.push(to);
        }
      }
    }
    frontier = next;
  }
  return distances;
}
