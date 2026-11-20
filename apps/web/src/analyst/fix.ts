/**
 * Thin wrapper over the engine's remediation functions. No security logic lives here: it calls the engine
 * with the session's in-memory context and returns what the engine returns, untouched.
 */
import {
  approveFixes,
  proposeDecoys,
  proposeFixes,
  proposeVisibility,
  renderPatch,
  validateFixes,
  validationIsCurrent,
  type Approval,
  type DecoySuggestion,
  type FixPlan,
  type ParameterValues,
  type VisibilityResult,
  type RenderedPatch,
  type Selection as FixSelection,
  type Validation,
} from '@hauntedcloud/engine';
import type { ScanSession } from './load';

export type { FixSelection };

/** What the Fix tab keeps in the app state. Typed values are the user's; everything else is an engine result. */
export interface FixState {
  selection: FixSelection;
  values: ParameterValues;
  /** For a visibility selection: which of the engine's plans is on screen (0 is the recommended one). */
  alt: number;
  /** The last "Check fix" result. Only current while `validationIsCurrent(plan, validation)`. */
  validation: Validation | null;
  approval: Approval | null;
  /** Edge ids the approved fix removes (from the engine's validation); the graph marks them. */
  removedEdgeIds: readonly string[];
}

export const startFix = (selection: FixSelection): FixState => ({ selection, values: {}, alt: 0, validation: null, approval: null, removedEdgeIds: [] });

/** The engine's plan for the current selection and typed values. No scan happens here. */
export function planFor(session: ScanSession, fix: FixState): FixPlan | null {
  if (session.remediation === null) return null;
  if (fix.selection.kind === 'visibility') return visibilityFor(session, fix)?.plans[fix.alt] ?? null;
  if (fix.selection.kind === 'decoy') return decoyFor(session, fix)?.plan ?? null;
  return proposeFixes(session.remediation, fix.selection, fix.values);
}

/** The engine's visibility plans for the step of a visibility selection: the recommended plan first, then the alternatives. */
export function visibilityFor(session: ScanSession, fix: FixState): VisibilityResult | null {
  if (session.remediation === null || fix.selection.kind !== 'visibility') return null;
  return proposeVisibility(session.remediation, fix.selection.key, fix.values);
}

/** The engine's decoy suggestion for the step of a decoy selection (typed values included). Never part of a fix set. */
export function decoyFor(session: ScanSession, fix: FixState): DecoySuggestion | null {
  if (session.remediation === null || fix.selection.kind !== 'decoy') return null;
  return proposeDecoys(session.remediation, fix.selection.key, fix.values)[0] ?? null;
}

/** `from>to>kind` (a residual step key) or `from|to` to the `from|to` key of a decoy selection. */
export function decoyKeyOf(stepKey: string): string {
  const [from, to] = stepKey.split(/[|>]/);
  return `${from ?? ''}|${to ?? ''}`;
}

/** The decoy suggestions of every residual step of "Fix all" (the engine's list, one per step; residual steps only). */
export function residualDecoys(session: ScanSession): DecoySuggestion[] {
  if (session.remediation === null) return [];
  const plan = proposeFixes(session.remediation, { kind: 'fixSet' }, {});
  const seen = new Set<string>();
  const out: DecoySuggestion[] = [];
  for (const step of plan.residual) {
    const key = decoyKeyOf(step.key);
    if (seen.has(key) || key === '|') continue;
    seen.add(key);
    const suggestion = proposeDecoys(session.remediation, key)[0];
    if (suggestion !== undefined) out.push(suggestion);
  }
  return out;
}

/** "Check fix": re-scan the patched model once. */
export function checkFix(session: ScanSession, plan: FixPlan): Validation | null {
  return session.remediation === null ? null : validateFixes(session.remediation, plan).combined;
}

export const isCurrent = (plan: FixPlan, validation: Validation | null): boolean => validationIsCurrent(plan, validation);

export const approve = (plan: FixPlan, validation: Validation, override: boolean): Approval => approveFixes(plan, validation, { override });

export function patchFor(session: ScanSession, plan: FixPlan, approval: Approval | null): RenderedPatch | null {
  return session.remediation === null ? null : renderPatch(session.remediation, plan, approval ?? undefined);
}
