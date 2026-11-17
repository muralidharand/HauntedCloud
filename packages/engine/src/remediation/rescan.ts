/**
 * The re-scan of a patched model, shared by validation and by apps that need the scanned result of an
 * approved fix (the maze rebuilds from it). One code path: apply the ops to the raw resources, re-map, re-scan.
 * No Node-only APIs.
 */
import type { AnalyzedScanResult } from '../analysis/types';
import { mapAndLink } from '../parsers/map-and-link';
import { scan } from '../scan';
import { applyOps } from './apply';
import type { RemediationContext } from './context';
import { collectOps } from './propose';
import type { FixPlan, Op } from './types';

/** Apply `ops`, re-map and re-scan. Throws like `scan` does; callers decide how to report it. */
export function scanPatched(ctx: RemediationContext, ops: readonly Op[]): AnalyzedScanResult {
  const patched = applyOps(ctx.raw, ops);
  const linked = mapAndLink(patched, ctx.mapOptions);
  return scan({ resources: linked.resources, ...ctx.scanInput });
}

export type RescanOutcome =
  | { ok: true; result: AnalyzedScanResult; planDigest: string }
  | { ok: false; reason: string };

/** The scanned result of the patched model for a fix plan. Never throws. */
export function rescanFixed(ctx: RemediationContext, plan: FixPlan): RescanOutcome {
  if (plan.conflicts.length > 0) return { ok: false, reason: plan.conflicts.map((c) => c.message).join(' ') };
  if (plan.proposals.some((p) => p.status === 'needs-parameters')) return { ok: false, reason: 'Some proposals still need a value.' };
  try {
    return { ok: true, result: scanPatched(ctx, collectOps(plan.proposals)), planDigest: plan.digest };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'the patched model could not be scanned' };
  }
}
