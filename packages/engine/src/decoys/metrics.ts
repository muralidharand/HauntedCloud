/**
 * Before and after of the two metrics for one listed path (.kiro/steering/decoys.md, "Two metrics per path").
 * The attacker takes the decoy when passing the holder, so `after` is the smaller non-null of the path's own value
 * and the decoy route's value. Pure; no Node-only APIs.
 */
import type { PathDetection } from '../detection/types';
import type { SecurityGraph } from '../graph/model';
import type { AttackPath } from '../analysis/types';
import { stepLogged } from '../analysis/collapse';
import { pathDetection } from '../detection/path-result';
import type { DecoyAlarmMap, EdgeDetection } from '../detection/types';
export interface Metric {
  firstLoggedStep: number | null;
  firstAlertedStep: number | null;
}
export type Gain = 'new' | 'earlier' | 'same' | 'later';
export interface MetricReport {
  before: Metric;
  after: Metric;
  gain: { logged: Gain; alerted: Gain };
}
const smaller = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.min(a, b));
export function gainOf(before: number | null, after: number | null): Gain {
  if (after === null) return before === null ? 'same' : 'later';
  if (before === null) return 'new';
  return after < before ? 'earlier' : after > before ? 'later' : 'same';
}
/** `own` is the detection result of the listed path, `route` the result of its decoy route. */
export function report(own: Pick<PathDetection, 'firstLoggedStep' | 'firstAlertedStep'>, route: Pick<PathDetection, 'firstLoggedStep' | 'firstAlertedStep'>): MetricReport {
  const before: Metric = { firstLoggedStep: own.firstLoggedStep, firstAlertedStep: own.firstAlertedStep };
  const after: Metric = {
    firstLoggedStep: smaller(own.firstLoggedStep, route.firstLoggedStep),
    firstAlertedStep: smaller(own.firstAlertedStep, route.firstAlertedStep),
  };
  return { before, after, gain: { logged: gainOf(before.firstLoggedStep, after.firstLoggedStep), alerted: gainOf(before.firstAlertedStep, after.firstAlertedStep) } };
}
/**
 * Score a decoy route with the same step rule as any listed path: the route is turned into a path whose steps
 * hold the edges of the (annotated) graph, then `pathDetection` does the rest.
 */
export function scoreRoute(graph: SecurityGraph, nodes: readonly string[], edges: readonly EdgeDetection[], decoys: DecoyAlarmMap): { detection: PathDetection; logged: (boolean | null)[] } {
  const byPair = new Map<string, SecurityGraph['edges'][number][]>();
  for (const e of graph.edges) {
    const key = `${e.from}\u0000${e.to}`;
    const list = byPair.get(key);
    if (list === undefined) byPair.set(key, [e]);
    else list.push(e);
  }
  const steps = nodes.slice(1).map((to, i) => {
    const from = nodes[i] as string;
    const pair = (byPair.get(`${from}\u0000${to}`) ?? []).slice().sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
    // A step without an edge cannot happen on a real route; it reads as unknown rather than as logged.
    const listed = pair.length === 0 ? [{ kind: 'read' as const, logged: null }] : pair.map((e) => ({ kind: e.kind, logged: e.logged }));
    return { from, to, kind: listed[0]?.kind ?? 'read', edges: listed };
  });
  const route = { id: 'route', nodes: [...nodes], steps } as unknown as AttackPath;
  const [detection] = pathDetection([route], edges, decoys) as [PathDetection];
  return { detection, logged: steps.map((s) => stepLogged(s.edges)) };
}
