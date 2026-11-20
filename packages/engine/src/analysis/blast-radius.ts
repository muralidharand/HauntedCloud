/**
 * Blast radius and "what if this key leaks?" (.kiro/steering/graph-model.md, "Analysis definitions").
 * Everything an attacker reaches after compromising one node, over every edge (certain and
 * conditional, any kind), with hop distance, summed sensitivity and the crown jewels among them.
 * Uses the one BFS of the engine (`bfsFrom` in basics.ts).
 *
 * Pure and deterministic. Never mutates its input. No Node-only APIs.
 */
import { GraphBuildError } from '../graph/errors';
import { INTERNET_ID, compareStrings } from '../graph/ids';
import type { Node, SecurityGraph } from '../graph/model';
import { bfsFrom, decoyIds, hopDistances, listCrownJewels, withoutDecoys } from './basics';
import type { BlastNode, BlastRadius, LeakSimulation } from './fix-types';
import type { AttackPath } from './types';

export interface BlastRadiusOptions {
  /** Keep only nodes within this many hops (integer >= 1). Default: unlimited. */
  maxHops?: number;
  /** Pinned crown jewels (node ids), so pinned nodes count as jewels in `crownJewels`. */
  pins?: readonly string[];
}

/** Sums are rounded to 4 decimals (as the risk factors are) so float noise cannot change a comparison. */
const round4 = (x: number): number => Math.round(x * 10000) / 10000;

function invalid(message: string): GraphBuildError {
  return new GraphBuildError('INVALID_RESOURCE', message);
}

function checkMaxHops(maxHops: number | undefined): void {
  if (maxHops !== undefined && (!Number.isInteger(maxHops) || maxHops < 1)) {
    throw invalid(`invalid blast radius option maxHops: ${String(maxHops)} (expected an integer >= 1)`);
  }
}

/**
 * Blast radius of `nodeId`: all nodes reachable from it, excluding the node itself, sorted by
 * hop distance then id. Throws `INVALID_RESOURCE` for an unknown node or an invalid `maxHops`.
 */
export function blastRadius(graph: SecurityGraph, nodeId: string, options: BlastRadiusOptions = {}): BlastRadius {
  checkMaxHops(options.maxHops);
  const nodes: ReadonlyMap<string, Node> = new Map(graph.nodes.map((n) => [n.id, n]));
  if (!nodes.has(nodeId)) throw invalid(`unknown node: ${nodeId}`);

  // Real nodes only: a decoy never enters `nodes`, `totalSensitivity` or `truncated`; it is listed separately.
  const real = withoutDecoys(graph);
  const reach = bfsFrom(real, nodeId, options.maxHops);
  const reachedDecoys = real === graph ? [] : decoysReached(graph, nodeId, options.maxHops);
  const reached: BlastNode[] = [];
  for (const [id, hops] of reach.distances) {
    if (id === nodeId) continue;
    const node = nodes.get(id) as Node;
    reached.push({ node: id, type: node.type, hops, sensitivity: node.sensitivity, via: reach.via.get(id) as string });
  }
  reached.sort((a, b) => a.hops - b.hops || compareStrings(a.node, b.node));

  const jewels = new Set(listCrownJewels(graph, options.pins ?? []));
  return {
    start: nodeId,
    nodes: reached,
    totalSensitivity: round4(reached.reduce((sum, n) => sum + n.sensitivity, 0)),
    crownJewels: reached.filter((n) => jewels.has(n.node)).map((n) => n.node).sort(compareStrings),
    maxHops: options.maxHops ?? null,
    truncated: reach.truncated,
    ...(reachedDecoys.length > 0 ? { decoyCount: reachedDecoys.length, decoys: reachedDecoys } : {}),
  };
}

/** Decoy nodes reachable from `start` within `maxHops` (sorted ids). */
function decoysReached(graph: SecurityGraph, start: string, maxHops: number | undefined): string[] {
  const decoys = decoyIds(graph);
  const reach = bfsFrom(graph, start, maxHops);
  return [...reach.distances.keys()].filter((id) => decoys.has(id)).sort(compareStrings);
}

/**
 * A node that can leak: an `identity`, a `secret`, or any node with an outgoing `credential` edge
 * (a credential holder). The one definition of the rule; the UI calls it instead of repeating it.
 */
export function isLeakSubject(graph: SecurityGraph, nodeId: string): boolean {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (node === undefined) return false;
  if (node.type === 'identity' || node.type === 'secret') return true;
  return graph.edges.some((e) => e.from === nodeId && e.kind === 'credential');
}

/**
 * "What if this key leaks?": the blast radius of an identity or credential node, plus whether the
 * subject is reachable from the internet and which current attack paths run through it. The radius
 * numbers are exactly those of `blastRadius` for the same node and options.
 */
export function leakSimulation(
  graph: SecurityGraph,
  subjectId: string,
  attackPaths: readonly AttackPath[] = [],
  options: BlastRadiusOptions = {},
): LeakSimulation {
  const subject = graph.nodes.find((n) => n.id === subjectId);
  if (subject === undefined) throw invalid(`unknown node: ${subjectId}`);
  if (!isLeakSubject(graph, subjectId)) {
    throw invalid(`${subjectId} (type ${subject.type}) is not an identity, a secret or a credential holder, so it cannot leak`);
  }
  const radius = blastRadius(graph, subjectId, options);
  const internetHops = hopDistances(graph, INTERNET_ID).get(subjectId) ?? null;
  return {
    ...radius,
    subject: { id: subject.id, type: subject.type },
    reachableFromInternet: internetHops !== null,
    internetHops,
    onAttackPaths: attackPaths.filter((p) => p.nodes.includes(subjectId)).map((p) => p.id),
  };
}
