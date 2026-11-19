/**
 * Fix proposals for a change (PR comment and `haunted diff`). First look among the steps the change added (steps
 * of the new paths that are missing from the base graph) for a generated fix that closes ALL new paths, checked
 * by a validation re-scan. If one exists it is the "change fix"; the minimal fix set restricted to the new paths
 * follows as "existing risk" (without the proposals the change fix already contains). If none exists, only the
 * minimal fix set is offered. Proposals only: nothing is applied. No Node-only APIs.
 */
import { stepKey } from '../analysis/fix-types';
import type { ChangeReport } from '../diff/types';
import type { FixSection } from '../report/markdown';
import type { RemediationContext } from './context';
import { renderPatch } from './patch';
import { proposeFixes } from './propose';
import type { FixPlan, Proposal, ResidualStep } from './types';
import { validateFixes } from './validate';

export interface FixBundle {
  /** Labels of parameters that still need a value. */
  needs: string[];
  /** Unified diff against the given `.tf` files, or null. */
  diff: string | null;
  /** Snippets of the fixes that cannot be a diff, or null. */
  snippets: string | null;
  residual: ResidualStep[];
  proposalIds: string[];
}

export interface PrFixes {
  /** `change`: `primary` closes every new path using only steps the change added. `minimal`: the minimal fix set only. */
  mode: 'change' | 'minimal' | 'none';
  primary: FixBundle | null;
  /** Mode `change` only: the minimal-fix-set proposals the primary does not already contain. */
  secondary: FixBundle | null;
  error: string | null;
}

export const NO_PR_FIXES: PrFixes = { mode: 'none', primary: null, secondary: null, error: null };
/** Candidate steps tried for the change fix (each costs one validation re-scan). */
const MAX_CANDIDATES = 8;

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function bundleOf(ctx: RemediationContext, plan: FixPlan): FixBundle {
  const patch = renderPatch(ctx, plan);
  const needs: string[] = [];
  for (const proposal of plan.proposals) {
    for (const p of proposal.parameters) if (p.required && p.value === undefined) needs.push(`${p.label} (${proposal.target})`);
  }
  return { needs, diff: patch.diff?.text ?? null, snippets: patch.snippets?.text ?? null, residual: plan.residual, proposalIds: plan.proposals.map((p) => p.id) };
}

/** The fixes of several steps (one `choke` selection each) merged into one plan; `skip` proposal ids are left out. */
function mergedPlan(ctx: RemediationContext, keys: readonly string[], skip: ReadonlySet<string>): FixPlan {
  const proposals = new Map<string, Proposal>();
  const residual = new Map<string, ResidualStep>();
  for (const key of [...keys].sort(byText)) {
    const plan = proposeFixes(ctx, { kind: 'choke', key });
    for (const p of plan.proposals) if (!proposals.has(p.id) && !skip.has(p.id)) proposals.set(p.id, p);
    for (const r of plan.residual) if (!residual.has(r.key)) residual.set(r.key, r);
  }
  return {
    selection: { kind: 'fixSet' },
    proposals: [...proposals.values()].sort((a, b) => byText(a.id, b.id)),
    residual: [...residual.values()].sort((a, b) => byText(a.key, b.key)),
    conflicts: [],
    hardening: [],
    digest: '',
  };
}

const stepKeysOf = (changes: ChangeReport['newPaths']): Set<string> => {
  const keys = new Set<string>();
  for (const c of changes) c.path.edgeKinds.forEach((kind, i) => keys.add(stepKey({ from: c.path.nodes[i] as string, to: c.path.nodes[i + 1] as string, kind })));
  return keys;
};

/** A single step whose generated fix makes every new path disappear from the re-scan, or null. */
function changeFixKey(ctx: RemediationContext, newPaths: ChangeReport['newPaths']): { key: string; plan: FixPlan } | null {
  const counts = new Map<string, number>();
  for (const c of newPaths) {
    for (const i of new Set(c.newSteps)) {
      const kind = c.path.edgeKinds[i];
      if (kind === undefined) continue;
      const key = stepKey({ from: c.path.nodes[i] as string, to: c.path.nodes[i + 1] as string, kind });
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const candidates = [...counts].filter(([, n]) => n === newPaths.length).map(([key]) => key).sort(byText).slice(0, MAX_CANDIDATES);
  const wanted = newPaths.map((c) => c.key);
  for (const key of candidates) {
    try {
      const plan = proposeFixes(ctx, { kind: 'choke', key });
      if (plan.proposals.length === 0) continue;
      const after = new Set(validateFixes(ctx, plan).combined.listedPaths.after);
      if (wanted.every((k) => !after.has(k))) return { key, plan };
    } catch {
      continue;
    }
  }
  return null;
}

export function buildPrFixes(
  ctx: RemediationContext | null,
  report: Pick<ChangeReport, 'newPaths'>,
  fixSetSteps: readonly { from: string; to: string; kind: string }[],
): PrFixes {
  if (ctx === null || report.newPaths.length === 0) return NO_PR_FIXES;
  try {
    const onNewPaths = stepKeysOf(report.newPaths);
    const minimalKeys = fixSetSteps.map((s) => stepKey(s)).filter((k) => onNewPaths.has(k));
    const change = changeFixKey(ctx, report.newPaths);
    if (change === null) {
      if (minimalKeys.length === 0) return NO_PR_FIXES;
      return { mode: 'minimal', primary: bundleOf(ctx, mergedPlan(ctx, minimalKeys, new Set())), secondary: null, error: null };
    }
    const primary = bundleOf(ctx, change.plan);
    let secondary: FixBundle | null = null;
    if (minimalKeys.length > 0) {
      const rest = bundleOf(ctx, mergedPlan(ctx, minimalKeys, new Set(primary.proposalIds)));
      if (rest.proposalIds.length > 0) secondary = rest;
    }
    return { mode: 'change', primary, secondary, error: null };
  } catch (err) {
    return { ...NO_PR_FIXES, error: err instanceof Error ? err.message : String(err) };
  }
}

export const PR_FIX_TITLES = {
  change: "Fix this PR's change",
  existing: 'Existing risk on this route',
  minimal: 'Fix for the new paths',
} as const;

/** Collapsed comment sections: a diff section and a snippets section per bundle. */
export function prFixSections(fixes: PrFixes): FixSection[] {
  const out: FixSection[] = [];
  const add = (title: string, bundle: FixBundle | null): void => {
    if (bundle === null) return;
    const needs = bundle.needs.map((n) => `Needs a value: ${n}`).join('\n\n');
    const prefix = needs === '' ? '' : `${needs}\n\n`;
    if (bundle.diff !== null) out.push({ title: `${title} (diff)`, body: `${prefix}\`\`\`\`diff\n${bundle.diff.trimEnd()}\n\`\`\`\`` });
    if (bundle.snippets !== null) out.push({ title: `${title} (snippets)`, body: `${bundle.diff === null ? prefix : ''}\`\`\`\`diff\n${bundle.snippets.trimEnd()}\n\`\`\`\`` });
  };
  if (fixes.mode === 'change') {
    add(PR_FIX_TITLES.change, fixes.primary);
    add(PR_FIX_TITLES.existing, fixes.secondary);
  } else add(PR_FIX_TITLES.minimal, fixes.primary);
  return out;
}
