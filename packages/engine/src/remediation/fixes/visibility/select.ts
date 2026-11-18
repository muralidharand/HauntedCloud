/**
 * Candidates of a visibility fix for one silent step. Cheapest first: fewest new resources, then an edit of an existing
 * resource before enabling a disabled one before a new one, then the generator id in code-unit order, then the target.
 *
 * No Node-only APIs.
 */
import { stepLogged } from '../../../analysis/collapse';
import { compareStrings } from '../../../graph/ids';
import type { Edge } from '../../../graph/model';
import { edgeKey } from '../../../graph/serialize';
import type { RemediationContext } from '../../context';
import { apigwStageAccessLog } from './apigw-stage-access-log';
import { flowLogAdd } from './flow-log-add';
import { trailDataEventsDynamodb } from './trail-data-events-dynamodb';
import { trailDataEventsLambda } from './trail-data-events-lambda';
import { trailDataEventsS3 } from './trail-data-events-s3';
import { trailEnableLogging } from './trail-enable-logging';
import type { VisibilityCandidate, VisibilityGenerator } from './types';

/** Registry order is not dispatch order: candidates are sorted. */
export const VISIBILITY_GENERATORS: readonly VisibilityGenerator[] = [
  apigwStageAccessLog,
  flowLogAdd,
  trailDataEventsDynamodb,
  trailDataEventsLambda,
  trailDataEventsS3,
  trailEnableLogging,
];

export type VisibilityReason = 'not-silent' | 'no-target';

export interface VisibilityCandidates {
  /** Absent when there are candidates. */
  reason?: VisibilityReason;
  candidates: VisibilityCandidate[];
}

export const visibilityStepKey = (from: string, to: string): string => `${from}|${to}`;

/** Silent edges of the step `from|to` of the scan, or undefined when the step is not silent (or unknown). */
export function silentEdges(ctx: RemediationContext, key: string): { from: string; to: string; edges: Edge[] } | undefined {
  const at = key.indexOf('|');
  if (at < 0) return undefined;
  const from = key.slice(0, at);
  const to = key.slice(at + 1);
  const edges = ctx.scan.graph.edges.filter((e) => e.from === from && e.to === to);
  if (edges.length === 0 || stepLogged(edges) !== false) return undefined;
  return { from, to, edges: edges.filter((e) => e.logged === false).sort((a, b) => compareStrings(edgeKey(a), edgeKey(b))) };
}

export function visibilityCandidates(ctx: RemediationContext, key: string): VisibilityCandidates {
  const step = silentEdges(ctx, key);
  const fromNode = step === undefined ? undefined : ctx.nodeById.get(step.from);
  const toNode = step === undefined ? undefined : ctx.nodeById.get(step.to);
  if (step === undefined || fromNode === undefined || toNode === undefined) return { reason: 'not-silent', candidates: [] };
  const candidates = VISIBILITY_GENERATORS.flatMap((g) => g.propose(ctx, { from: fromNode, to: toNode, edges: step.edges }));
  candidates.sort(
    (a, b) =>
      a.newResources - b.newResources ||
      a.tier - b.tier ||
      compareStrings(a.generator, b.generator) ||
      compareStrings(a.draft.target, b.draft.target),
  );
  return candidates.length === 0 ? { reason: 'no-target', candidates } : { candidates };
}
