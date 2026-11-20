/**
 * Stage 1 of the proof (.kiro/steering/decoys.md, design "Two-stage proof"): apply the patch to the raw model, map
 * and link, build the graph and run the detection analysis, exactly the passes `scan()` runs before path search,
 * then read the touch step. The listed attack paths are unchanged by construction (property 24), so the decoy routes
 * are taken from the scan before the patch. Stage 2 (`stage2`) is the full re-scan; both must agree (tested).
 * No Node-only APIs.
 */
import type { AttackPath } from '../analysis/types';
import { stepLogged } from '../analysis/collapse';
import { analyzeDetection } from '../detection/analyze';
import type { EdgeDetection, PathDetection } from '../detection/types';
import type { SecurityGraph } from '../graph/model';
import { buildGraph } from '../graph/builder';
import { edgeKey } from '../graph/serialize';
import { mapAndLink } from '../parsers/map-and-link';
import { applyOps } from '../remediation/apply';
import type { RemediationContext } from '../remediation/context';
import { scanPatched } from '../remediation/rescan';
import type { Op } from '../remediation/types';
import { alertRoutesOf, alertWired } from './alert-route';
import { decoyRoutes, topPath } from './holder';
import { report, scoreRoute, type MetricReport } from './metrics';
export interface RouteResult {
  path: AttackPath;
  /** The decoy route (`path.nodes[0..holderIndex] + [decoy]`). */
  nodes: string[];
  loggedRoute: (boolean | null)[];
  /** Detection of the route with the alarm applied. */
  detection: PathDetection;
  report: MetricReport;
}
export interface Stage1Result {
  /** The decoy node exists in the patched graph and is a decoy. */
  decoyPresent: boolean;
  /** `logged` of the holder to decoy step. */
  touchLogged: boolean | null;
  /** Why the touch step is not recorded (reason code of the decoy edge), when it is not. */
  touchReason: string | undefined;
  alertWired: boolean | null;
  /** The key (`from|kind|to`) of the holder to decoy edge, when it exists. */
  touchEdge: string | undefined;
  /** Every listed path through the holder, the top path first. */
  routes: RouteResult[];
}
export interface Stage1Input {
  ctx: RemediationContext;
  ops: readonly Op[];
  /** Node ids. */
  decoyNode: string;
  holder: string;
  step: { from: string; to: string };
  /** The decoy's name (the alarm filters on it). */
  name: string;
}
/**
 * Score the decoy route of every listed path that contains the holder (the top path of the step first) on an
 * annotated graph, with the alarm state given. Shared by stage 1 and by validation, so both read one rule.
 */
export function scoreRoutes(
  ctx: RemediationContext,
  graph: SecurityGraph,
  edges: readonly EdgeDetection[],
  at: { holder: string; decoyNode: string; step: { from: string; to: string }; wired: boolean | null },
): RouteResult[] {
  const preferred = topPath(ctx.scan.attackPaths, at.step);
  const routes = decoyRoutes(ctx.scan.attackPaths, at.holder, at.decoyNode, preferred);
  const alarms = new Map([[at.decoyNode, { alertWired: at.wired }]]);
  const own = new Map(ctx.scan.detection.paths.map((p) => [p.id, p]));
  return routes.map((route) => {
    const scored = scoreRoute(graph, route.nodes, edges, alarms);
    const before = own.get(route.path.id) ?? { firstLoggedStep: null, firstAlertedStep: null };
    return { path: route.path, nodes: route.nodes, loggedRoute: scored.logged, detection: scored.detection, report: report(before, scored.detection) };
  });
}
export function stage1(input: Stage1Input): Stage1Result {
  const { ctx, ops, decoyNode, holder, step, name } = input;
  const patched = applyOps(ctx.raw, ops);
  const linked = mapAndLink(patched, ctx.mapOptions);
  const built = buildGraph(linked.resources, { crownJewelPins: ctx.scanInput.crownJewelPins, requiredAccess: ctx.scanInput.requiredAccess, strict: false });
  const detected = analyzeDetection(built.graph, linked.resources);
  const graph = detected.graph;
  const decoyPresent = graph.nodes.some((n) => n.id === decoyNode && n.decoy === true);
  // The touch step is every holder to decoy edge (read, and write when the holder may also write it); it takes the
  // least-logged value of its edges, the same step rule as any path (and as stage 2). The reason is that edge's.
  const touchEdges = graph.edges.filter((e) => e.from === holder && e.to === decoyNode);
  const rankOf = (v: boolean | null): number => (v === false ? 0 : v === null ? 1 : 2);
  const touch = [...touchEdges].sort((a, b) => rankOf(a.logged) - rankOf(b.logged) || (edgeKey(a) < edgeKey(b) ? -1 : edgeKey(a) > edgeKey(b) ? 1 : 0))[0];
  const detail = touch === undefined ? undefined : detected.edges.find((e) => e.key === edgeKey(touch));
  const touchLogged = touch === undefined ? null : stepLogged(touchEdges);
  const wired = alertWired({ kind: 'decoy-secret', name }, alertRoutesOf(linked.resources), touchLogged);
  const results = scoreRoutes(ctx, graph, detected.edges, { holder, decoyNode, step, wired });
  return {
    decoyPresent,
    touchLogged,
    touchReason: detail === undefined ? undefined : detail.reason,
    alertWired: wired,
    touchEdge: touch === undefined ? undefined : edgeKey(touch),
    routes: results,
  };
}
/** Stage 2: the full re-scan of the patched model; returns what `scan().decoys` says about the decoy. */
export function stage2(ctx: RemediationContext, ops: readonly Op[], decoyNode: string) {
  const result = scanPatched(ctx, ops);
  return { result, decoy: result.decoys.find((d) => d.node === decoyNode) };
}
