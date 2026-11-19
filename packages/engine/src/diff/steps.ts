/**
 * The step rule (cli-and-pr-bot.md, "New and closed path"). A head path is new only when one of its steps
 * (node pair + primary kind) is not an edge of the base graph; a base path is closed only when one of its
 * steps is not an edge of the head graph. The top-k lists never decide it.
 * No Node-only APIs.
 */
import type { AttackPath } from '../analysis/types';
import type { SecurityGraph } from '../graph/model';
import { edgeKey } from '../graph/serialize';

/** `from|kind|to`, the `edgeKey` convention of the graph. */
export const stepKey = (from: string, to: string, kind: string): string => edgeKey({ from, to, kind: kind as Parameters<typeof edgeKey>[0]['kind'] });

/** Every edge key of the graph (all kinds, certain and conditional). */
export const edgeSet = (graph: SecurityGraph): Set<string> => new Set(graph.edges.map((e) => edgeKey(e)));

type PathSteps = Pick<AttackPath, 'nodes' | 'edgeKinds'>;

/** Indexes of the steps of `path` that are not in `edges`. */
export function missingSteps(path: PathSteps, edges: ReadonlySet<string>): number[] {
  const out: number[] = [];
  for (let i = 0; i < path.edgeKinds.length; i++) {
    if (!edges.has(stepKey(path.nodes[i] as string, path.nodes[i + 1] as string, path.edgeKinds[i] as string))) out.push(i);
  }
  return out;
}

export const isNewPath = (path: PathSteps, baseEdges: ReadonlySet<string>): boolean => missingSteps(path, baseEdges).length > 0;
export const isClosedPath = (path: PathSteps, headEdges: ReadonlySet<string>): boolean => missingSteps(path, headEdges).length > 0;
