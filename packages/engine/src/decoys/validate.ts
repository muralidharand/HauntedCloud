/**
 * Validation of a decoy plan (.kiro/steering/decoys.md, "Validation"): what the re-scan of the patched model says
 * about the decoy, and proof that nothing real changed. The generic validation (reachability, edges, min cut,
 * exposed sensitivity, blast radius) runs on the real graph, with decoy nodes and their edges filtered out; this
 * module adds the `decoy` block and its flags. Pure; no Node-only APIs.
 */
import { hopDistances, listCrownJewels } from '../analysis/basics';
import type { AnalyzedScanResult } from '../analysis/types';
import { compareStrings, INTERNET_ID, nodeId } from '../graph/ids';
import type { SecurityGraph } from '../graph/model';
import { edgeKey } from '../graph/serialize';
import { applyOps } from '../remediation/apply';
import type { RemediationContext } from '../remediation/context';
import type { DecoyValidation, FixPlan, Flag, Warning } from '../remediation/types';
import { scoreRoutes } from './proof';
import { parseStep } from './propose';
export interface DecoyValidationResult {
  decoy: DecoyValidation | undefined;
  flags: Flag[];
  warnings: Warning[];
  message?: string;
}
/** `from|kind|to` -> `logged` of the edges between real nodes. */
function realEdges(graph: SecurityGraph): Map<string, boolean | null> {
  const decoys = new Set(graph.nodes.filter((n) => n.decoy === true).map((n) => n.id));
  return new Map(graph.edges.filter((e) => !decoys.has(e.from) && !decoys.has(e.to)).map((e) => [edgeKey(e), e.logged]));
}
const symmetricDifference = (a: readonly string[], b: readonly string[]): number => {
  const sa = new Set(a);
  const sb = new Set(b);
  return a.filter((x) => !sb.has(x)).length + b.filter((x) => !sa.has(x)).length;
};
const reachable = (graph: SecurityGraph): string[] => [...hopDistances(graph, INTERNET_ID).keys()].filter((id) => id !== INTERNET_ID).sort(compareStrings);
/** The `decoy` block, flags and warnings of a decoy plan whose patched model was re-scanned as `after`. */
export function validateDecoy(ctx: RemediationContext, plan: FixPlan, after: AnalyzedScanResult): DecoyValidationResult {
  const selection = plan.selection;
  const proposal = plan.proposals[0];
  const step = selection.kind === 'decoy' ? parseStep(selection.key) : undefined;
  const known = new Set(ctx.scan.decoys.map((d) => d.node));
  const added = after.decoys.find((d) => !known.has(d.node));
  if (selection.kind !== 'decoy' || proposal === undefined || step === undefined || added === undefined) {
    return { decoy: undefined, flags: ['invalid-patch'], warnings: [], message: 'The patched model has no decoy: the decoy was not recognised (tag and shape).' };
  }
  const holder = nodeId('identity', proposal.target);
  const wired = added.alertWired;
  const routes = scoreRoutes(ctx, after.graph, after.detection.edges, { holder, decoyNode: added.node, step, wired });
  const top = routes[0];
  const touchLogged = top === undefined ? null : (top.loggedRoute[top.loggedRoute.length - 1] ?? null);
  const touchStep = top === undefined ? null : top.nodes.length - 1;
  const detectedAtStep = touchLogged === true ? touchStep : null;
  // Nothing real may change: real edges (added, removed, a lowered `logged`), the real reachable set, the crown jewels.
  const beforeEdges = realEdges(ctx.scan.graph);
  const afterEdges = realEdges(after.graph);
  let edgesChanged = 0;
  for (const [key, logged] of beforeEdges) {
    if (!afterEdges.has(key)) edgesChanged += 1;
    else if (logged === true && afterEdges.get(key) !== true) edgesChanged += 1;
  }
  for (const key of afterEdges.keys()) if (!beforeEdges.has(key)) edgesChanged += 1;
  const reachChange =
    symmetricDifference(reachable(ctx.scan.graph), reachable(after.graph)) +
    symmetricDifference(listCrownJewels(ctx.scan.graph, ctx.scan.crownJewelPins), listCrownJewels(after.graph, after.crownJewelPins));
  const decoy: DecoyValidation = {
    kind: selection.decoyKind,
    holder,
    touchStep,
    detectedAtStep,
    alertWired: wired,
    paths: routes.map((r) => ({
      key: r.path.nodes.join('>'),
      id: r.path.id,
      decoyRoute: r.nodes,
      loggedRoute: r.loggedRoute,
      before: r.report.before,
      after: r.report.after,
      gain: r.report.gain,
    })),
    realEdgesChanged: edgesChanged,
    realReachabilityChange: reachChange,
  };
  const flags: Flag[] = [];
  if (detectedAtStep === null) flags.push('unlogged-trap');
  if (wired !== true) flags.push('decoy-unwired');
  if (edgesChanged > 0 || reachChange > 0) flags.push('decoy-changes-real');
  // No subscriber: the plan adds a topic and nothing subscribes to it (the alarm is wired, nobody is told).
  const patched = applyOps(ctx.raw, proposal.ops);
  const topics = proposal.ops.flatMap((op) => (op.op === 'add-resource' && op.resource.awsType === 'aws_sns_topic' ? [op.resource.address] : []));
  const subscribed = patched.some((r) => r.awsType === 'aws_sns_topic_subscription' && topics.some((t) => (r.refs.topic_arn ?? []).includes(t)));
  const warnings: Warning[] = topics.length > 0 && !subscribed ? ['no-subscriber'] : [];
  return { decoy, flags, warnings };
}
