/** The fix proposal for a scan's minimal fix set: engine calls only, nothing is applied or written. */
import { proposeFixes, renderPatch, type FixPlan, type Proposal, type RemediationContext, type ResidualStep } from '@hauntedcloud/engine';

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

function viewOf(plan: FixPlan, ctx: RemediationContext): FixView {
  const patch = renderPatch(ctx, plan);
  const needs: string[] = [];
  for (const proposal of plan.proposals) {
    for (const p of proposal.parameters) {
      if (p.required && p.value === undefined) needs.push(`${p.label} (${proposal.target})`);
    }
  }
  return { needs, diff: patch.diff?.text ?? null, snippets: patch.snippets?.text ?? null, residual: plan.residual, error: null };
}
export function buildFixView(ctx: RemediationContext | null): FixView {
  if (ctx === null || ctx.scan.minimalFixSet.steps.length === 0) return NO_FIXES;
  try {
    return viewOf(proposeFixes(ctx, { kind: 'fixSet' }), ctx);
  } catch (err) {
    return { ...NO_FIXES, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Fixes for the given steps (each by a `choke` selection), merged into one patch. Steps without a generator come back as residual. */
export function buildFixViewForSteps(ctx: RemediationContext | null, stepKeys: readonly string[]): FixView {
  if (ctx === null || stepKeys.length === 0) return NO_FIXES;
  try {
    const proposals = new Map<string, Proposal>();
    const residual = new Map<string, ResidualStep>();
    for (const key of [...stepKeys].sort()) {
      const plan = proposeFixes(ctx, { kind: 'choke', key });
      for (const p of plan.proposals) if (!proposals.has(p.id)) proposals.set(p.id, p);
      for (const r of plan.residual) if (!residual.has(r.key)) residual.set(r.key, r);
    }
    const merged: FixPlan = {
      selection: { kind: 'fixSet' },
      proposals: [...proposals.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      residual: [...residual.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
      conflicts: [],
      hardening: [],
      digest: '',
    };
    return viewOf(merged, ctx);
  } catch (err) {
    return { ...NO_FIXES, error: err instanceof Error ? err.message : String(err) };
  }
}
