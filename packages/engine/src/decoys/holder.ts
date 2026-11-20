/**
 * Placement (.kiro/steering/decoys.md, "Placement"): the top path of a step, the holder (the identity the attacker
 * holds at that point) and the decoy routes of every listed path through the holder. Pure; no Node-only APIs.
 */
import type { AttackPath } from '../analysis/types';
import type { SecurityGraph } from '../graph/model';
export interface StepRef {
  from: string;
  to: string;
}
/** The first listed path (scan order = best rank first) that has the step `from -> to`. */
export function topPath(paths: readonly AttackPath[], step: StepRef): AttackPath | undefined {
  return paths.find((p) => p.nodes.some((n, i) => n === step.from && p.nodes[i + 1] === step.to));
}
export type HolderResult = { ok: true; holder: string; index: number } | { ok: false; reason: 'no-holder' };
/** The earliest identity node of `path` at an index >= the index of the step's `from` node. */
export function holderOf(graph: SecurityGraph, path: AttackPath, step: StepRef): HolderResult {
  const start = path.nodes.findIndex((n, i) => n === step.from && path.nodes[i + 1] === step.to);
  if (start < 0) return { ok: false, reason: 'no-holder' };
  const types = new Map(graph.nodes.map((n) => [n.id, n.type]));
  for (let i = start; i < path.nodes.length; i += 1) {
    if (types.get(path.nodes[i] as string) === 'identity') return { ok: true, holder: path.nodes[i] as string, index: i };
  }
  return { ok: false, reason: 'no-holder' };
}
export interface DecoyRoute {
  /** The listed path the route follows. */
  path: AttackPath;
  /** `path.nodes[0..holderIndex] + [decoy]`. */
  nodes: string[];
}
/** One route per listed path that contains the holder; the path with the best rank (scan order) first. */
export function decoyRoutes(paths: readonly AttackPath[], holder: string, decoy: string, preferred?: AttackPath): DecoyRoute[] {
  const routes: DecoyRoute[] = [];
  for (const path of paths) {
    const at = path.nodes.indexOf(holder);
    if (at >= 0) routes.push({ path, nodes: [...path.nodes.slice(0, at + 1), decoy] });
  }
  if (preferred === undefined) return routes;
  return [...routes.filter((r) => r.path === preferred), ...routes.filter((r) => r.path !== preferred)];
}
