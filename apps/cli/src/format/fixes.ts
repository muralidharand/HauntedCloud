/** The fix proposal for a scan's minimal fix set: engine calls only, nothing is applied or written. */
import { proposeFixes, renderPatch, type RemediationContext, type ResidualStep } from '@hauntedcloud/engine';

export interface FixView {
  /** Labels of parameters that still need a value ("needs a value: <label>"). */
  needs: string[];
  /** Unified diff of the fixes written against the given `.tf` files, or null. */
  diff: string | null;
  /** Snippets of the fixes that cannot be a diff, or null. */
  snippets: string | null;
  residual: ResidualStep[];
  /** Set when the proposal could not be built. */
  error: string | null;
}

export const NO_FIXES: FixView = { needs: [], diff: null, snippets: null, residual: [], error: null };

export function buildFixView(ctx: RemediationContext | null): FixView {
  if (ctx === null || ctx.scan.minimalFixSet.steps.length === 0) return NO_FIXES;
  try {
    const plan = proposeFixes(ctx, { kind: 'fixSet' });
    const patch = renderPatch(ctx, plan);
    const needs: string[] = [];
    for (const proposal of plan.proposals) {
      for (const p of proposal.parameters) {
        if (p.required && p.value === undefined) needs.push(`${p.label} (${proposal.target})`);
      }
    }
    return { needs, diff: patch.diff?.text ?? null, snippets: patch.snippets?.text ?? null, residual: plan.residual, error: null };
  } catch (err) {
    return { ...NO_FIXES, error: err instanceof Error ? err.message : String(err) };
  }
}
