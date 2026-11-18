/**
 * Detection analysis (.kiro/steering/detection-coverage.md): fills `Edge.logged` from the logging
 * facts of the plan, after the graph is built. Returns an annotated COPY of the graph (equal to the
 * input except `logged`) and the per-edge results. Never changes edge existence, weight, kind,
 * confidence or evidence, and never reads `logged` of the input.
 *
 * Pure and deterministic: results are sorted by edge key and do not depend on resource order.
 * No Node-only APIs.
 */
import { compareStrings, nodeId } from '../graph/ids';
import type { Edge, NormalizedResource, Node, SecurityGraph } from '../graph/model';
import { edgeKey } from '../graph/serialize';
import { alertsFor } from './alerts';
import { apiGatewayVerdict } from './api-gateway';
import { cloudtrailData, cloudtrailDataAbsence, cloudtrailManagement, type Direction, type Trail, type Verdict } from './cloudtrail';
import type { GuardDutyFacts, ResourceFacts } from './facts-types';
import { flowLogVerdict, type FlowLog } from './flow-log';
import { guardProves, mappingRowFor, type MappingRow } from './mappings';
import type { EdgeDetection } from './types';

interface Plan {
  facts: ReadonlyMap<string, ResourceFacts>;
  trails: Trail[];
  flows: FlowLog[];
  detectors: GuardDutyFacts[];
}

function indexPlan(resources: readonly NormalizedResource[]): Plan {
  const facts = new Map<string, ResourceFacts>();
  const plan: Plan = { facts, trails: [], flows: [], detectors: [] };
  for (const r of resources) {
    const f = r.detection;
    if (f === undefined) continue;
    facts.set(nodeId(r.type, r.address), f);
    const logging = f.logging;
    if (logging === undefined) continue;
    if (logging.kind === 'cloudtrail') plan.trails.push({ address: r.address, facts: logging });
    else if (logging.kind === 'flow-log') plan.flows.push({ address: r.address, facts: logging });
    else if (logging.kind === 'guardduty') plan.detectors.push(logging);
  }
  plan.trails.sort((a, b) => compareStrings(a.address, b.address));
  plan.flows.sort((a, b) => compareStrings(a.address, b.address));
  return plan;
}

const unverified: Verdict = { logged: null, reason: 'unverified-mapping' };

/** The verdict of one row for one edge (before the `proves` guard). */
function evaluate(row: MappingRow, edge: Edge, to: Node, plan: Plan): Verdict {
  const target: ResourceFacts = plan.facts.get(to.id) ?? {};
  const direction: Direction = edge.kind === 'read' ? 'read' : edge.kind === 'write' ? 'write' : 'either';
  const data = (type: 'S3' | 'Lambda' | 'DynamoDB', dir: Direction): Verdict =>
    cloudtrailData(plan.trails, { type, name: target.resourceName, direction: dir, region: target.region });
  switch (row.id) {
    case 'NETWORK-FLOW':
      return flowLogVerdict(plan.flows, target.network);
    case 'APIGW-ACCESS':
      return apiGatewayVerdict(target.logging?.kind === 'api-stages' ? target.logging : undefined);
    case 'LAMBDA-URL-ENTRY':
      return cloudtrailDataAbsence(plan.trails, 'Lambda');
    case 'LAMBDA-INVOKE':
      return data('Lambda', 'either');
    case 'S3-OBJECT':
      return data('S3', direction);
    case 'DYNAMODB-ITEM':
      return data('DynamoDB', 'either');
    case 'SECRET':
      return cloudtrailManagement(plan.trails, { scope: 'regional', direction, region: target.region });
    case 'ASSUME':
      return cloudtrailManagement(plan.trails, { scope: 'sts', direction: 'either' });
    case 'ESCALATE':
      return cloudtrailManagement(plan.trails, { scope: 'iam', direction: 'either' });
    case 'BEDROCK-AGENT':
      return cloudtrailDataAbsence(plan.trails, 'BedrockAgentAlias');
    default:
      return unverified;
  }
}

function edgeDetection(edge: Edge, from: Node | undefined, to: Node | undefined, plan: Plan): EdgeDetection {
  const key = edgeKey(edge);
  if (from === undefined || to === undefined) return { key, logged: null, sources: [], alerts: [], reason: 'unverified-mapping' };
  const alerts = alertsFor(edge, from, to, plan.detectors);
  const row = mappingRowFor(edge, from, to);
  if (row === undefined || row.source === null) return { key, logged: null, sources: [], alerts, reason: 'unverified-mapping' };
  const verdict = evaluate(row, edge, to, plan);
  const guarded = guardProves(row, verdict.logged);
  if (guarded.unverified && verdict.logged !== null) return { key, logged: null, sources: [], alerts, reason: 'unverified-mapping' };
  return {
    key,
    logged: guarded.logged,
    sources: guarded.logged === true ? [row.source] : [],
    alerts,
    reason: verdict.reason,
  };
}

export interface DetectionAnalysis {
  /** Equal to the input graph except `logged`. */
  graph: SecurityGraph;
  /** One entry per edge, sorted by key. */
  edges: EdgeDetection[];
}

export function analyzeDetection(graph: SecurityGraph, resources: readonly NormalizedResource[]): DetectionAnalysis {
  const plan = indexPlan(resources);
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const results = new Map<string, EdgeDetection>();
  const annotated = graph.edges.map((edge): Edge => {
    const result = edgeDetection(edge, nodes.get(edge.from), nodes.get(edge.to), plan);
    results.set(result.key, result);
    return { ...edge, logged: result.logged };
  });
  const edges = [...results.values()].sort((a, b) => compareStrings(a.key, b.key));
  return { graph: { ...graph, edges: annotated }, edges };
}
