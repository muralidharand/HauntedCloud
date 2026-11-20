/**
 * `scan().decoys`: one result per decoy node of the plan (.kiro/steering/decoys.md, "Graph and scan
 * representation"). The route is the best listed path (scan order) that passes an identity able to read the decoy.
 * Runs after the detection analysis and changes nothing the other analyses report. Pure; no Node-only APIs.
 */
import type { AttackPath } from '../analysis/types';
import { addressOfNode } from './node-address';
import type { DecoyAlarmMap, EdgeDetection } from '../detection/types';
import { compareStrings } from '../graph/ids';
import type { BuildWarning, NormalizedResource, SecurityGraph } from '../graph/model';
import { alertRoutesOf, alertWired } from './alert-route';
import { decoyRoutes } from './holder';
import { scoreRoute } from './metrics';
import type { DecoyResult } from './types';
export interface DecoyAnalysis {
  decoys: DecoyResult[];
  warnings: BuildWarning[];
  /** Decoy node id -> alarm state, as `pathDetection` wants it. */
  alarms: DecoyAlarmMap;
}
export function analyzeDecoys(
  graph: SecurityGraph,
  resources: readonly NormalizedResource[],
  attackPaths: readonly AttackPath[],
  edges: readonly EdgeDetection[],
): DecoyAnalysis {
  const decoyNodes = graph.nodes.filter((n) => n.decoy === true).sort((a, b) => compareStrings(a.id, b.id));
  if (decoyNodes.length === 0) return { decoys: [], warnings: [], alarms: new Map() };
  const routes = alertRoutesOf(resources);
  const nodeType = new Map(graph.nodes.map((n) => [n.id, n.type]));
  const decoys: DecoyResult[] = [];
  const warnings: BuildWarning[] = [];
  const alarms = new Map<string, { alertWired: boolean | null }>();
  for (const node of decoyNodes) {
    const holders = [...new Set(graph.edges.filter((e) => e.to === node.id && nodeType.get(e.from) === 'identity').map((e) => e.from))].sort(compareStrings);
    // The best-ranked listed path that contains any holder; its first holder on the path is the placement point.
    let best: { holder: string; nodes: string[] } | undefined;
    for (const path of attackPaths) {
      const holder = path.nodes.find((n) => holders.includes(n));
      if (holder === undefined) continue;
      best = { holder, nodes: decoyRoutes([path], holder, node.id)[0]?.nodes ?? [] };
      break;
    }
    let logged: (boolean | null)[] = [];
    let detectedAtStep: number | null = null;
    let touch: boolean | null = null;
    if (best !== undefined) {
      const scored = scoreRoute(graph, best.nodes, edges, new Map());
      logged = scored.logged;
      touch = logged[logged.length - 1] ?? null;
      detectedAtStep = touch === true ? logged.length : null;
    } else {
      const direct = graph.edges.filter((e) => e.to === node.id && holders.includes(e.from)).map((e) => e.logged);
      touch = direct.length === 0 ? null : direct.includes(false) ? false : direct.includes(null) ? null : true;
    }
    const wired = alertWired({ kind: 'decoy-secret', name: node.name }, routes, touch);
    alarms.set(node.id, { alertWired: wired });
    let firstAlertedStep: number | null = null;
    if (best !== undefined) firstAlertedStep = scoreRoute(graph, best.nodes, edges, new Map([[node.id, { alertWired: wired }]])).detection.firstAlertedStep;
    decoys.push({
      node: node.id,
      kind: 'decoy-secret',
      holder: best?.holder ?? holders[0] ?? null,
      route: best?.nodes ?? [],
      logged,
      detectedAtStep,
      alertWired: wired,
      firstAlertedStep,
    });
    if (detectedAtStep === null) {
      warnings.push({ code: 'BLIND_DECOY', address: addressOfNode(node.id), message: `decoy ${node.id} would not be recorded in any log, so touching it raises no alarm` });
    }
  }
  return { decoys, warnings, alarms };
}
