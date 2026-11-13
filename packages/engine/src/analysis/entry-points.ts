/**
 * Entry points and crown jewels with the detail the analysis result carries.
 * The selection rules are those of `basics.ts` (the only implementation of the definitions in
 * graph-model.md); this module adds the edges, techniques and reasons.
 *
 * Pure and deterministic. No Node-only APIs.
 */
import { INTERNET_ID, compareStrings } from '../graph/ids';
import type { SecurityGraph } from '../graph/model';
import { CROWN_JEWEL_THRESHOLD } from '../graph/sensitivity';
import { listCrownJewels, listEntryPoints } from './basics';
import { collapseEdges, edgeDetail } from './collapse';
import type { CrownJewel, EntryPoint } from './types';

/**
 * One `EntryPoint` per node with an incoming edge from `internet`, sorted by node id.
 * `edgeKind` is the kind of the primary `internet` edge (parallel edges collapse); `edges` lists
 * every `internet -> node` edge, primary first.
 */
export function describeEntryPoints(graph: SecurityGraph): EntryPoint[] {
  const collapsed = collapseEdges(graph);
  const result: EntryPoint[] = [];
  for (const node of listEntryPoints(graph)) {
    const step = collapsed.step(INTERNET_ID, node);
    if (step === undefined) continue;
    const edges = step.edges.map(edgeDetail);
    result.push({
      node,
      edgeKind: step.primary.kind,
      edges,
      confidence: step.confidence,
      techniques: [...new Set(edges.map((e) => e.technique))].sort(compareStrings),
    });
  }
  return result;
}

/**
 * Crown jewels with the reason: `sensitivity` (data or secret at or above the threshold),
 * `pin` (manually pinned only) or `both`. Sorted by node id. `internet` is never a crown jewel,
 * even when pinned.
 */
export function describeCrownJewels(graph: SecurityGraph, pins: readonly string[] = []): CrownJewel[] {
  const pinned = new Set(pins);
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const result: CrownJewel[] = [];
  for (const id of listCrownJewels(graph, pins)) {
    const node = nodes.get(id);
    if (node === undefined || node.id === INTERNET_ID) continue;
    const bySensitivity = (node.type === 'data' || node.type === 'secret') && node.sensitivity >= CROWN_JEWEL_THRESHOLD;
    const byPin = pinned.has(id);
    result.push({ node: id, reason: bySensitivity && byPin ? 'both' : byPin ? 'pin' : 'sensitivity', sensitivity: node.sensitivity });
  }
  return result;
}
