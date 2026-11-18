/**
 * proposeVisibility: the plans that make ONE silent step visible (detection-coverage.md, "Visibility fixes").
 * Each candidate is its own plan (one proposal) so it can be validated and approved alone; the first plan is the
 * recommended one (cheapest), the others are alternatives. These plans are hardening: they never close a path, are
 * never part of `fixSet` or a fix-all, and are validated like any other plan (reachability unchanged, stealth lower).
 *
 * No Node-only APIs.
 */
import { proposalId } from './ids';
import type { RemediationContext } from './context';
import { buildProposal, planDigest } from './propose';
import { visibilityCandidates, type VisibilityReason } from './fixes/visibility/select';
import type { FixPlan, ParameterValues } from './types';

export interface VisibilityResult {
  /** The step key `from|to`. */
  key: string;
  /** `not-silent`: the step is logged or unknown (nothing to do); `no-target`: no change in the plan makes it visible. */
  reason?: VisibilityReason;
  /** Recommended plan first. Empty when `reason` is set. */
  plans: FixPlan[];
}

export function proposeVisibility(ctx: RemediationContext, key: string, values: ParameterValues = {}): VisibilityResult {
  const { reason, candidates } = visibilityCandidates(ctx, key);
  if (reason !== undefined) return { key, reason, plans: [] };
  const plans = candidates.map((candidate): FixPlan => {
    const id = proposalId(candidate.draft.site);
    const proposal = buildProposal(ctx, id, candidate.draft, [], values[id]);
    return { selection: { kind: 'visibility', key }, proposals: [proposal], residual: [], conflicts: [], hardening: [], digest: planDigest([proposal]) };
  });
  return { key, plans };
}
