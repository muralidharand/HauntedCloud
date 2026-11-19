/**
 * The patch the user downloads: one unified diff of every diff-mode proposal (files and hunks in a fixed order),
 * and one text file with the snippets of the others. Nothing is written anywhere: this builds text.
 *
 * No Node-only APIs.
 */
import { applyOps } from './apply';
import type { RemediationContext } from './context';
import { collectOps } from './propose';
import { applyEdits, overlaps, renderPlans } from './text/render-plan';
import type { TextEdit } from './text/policy-edit';
import { renderSnippet } from './text/snippet';
import { renderUnifiedDiff } from './text/unified-diff';
import type { Approval, FixPlan, Proposal } from './types';

export const PATCH_NOTICE = 'Proposed fix for review. Do not apply to a live account without review.';

export interface RenderedPatch {
  /** All diff-mode proposals as one unified diff; `null` when there is none. */
  diff: { name: string; text: string } | null;
  /** The snippets of the other proposals (and of any diff proposal that could not be combined); `null` when there is none. */
  snippets: { name: string; text: string } | null;
  /** The changed files, before and after. */
  files: Array<{ name: string; before: string; after: string }>;
  /** The patched model (always produced, whatever the mode). */
  patched: ReturnType<typeof applyOps>;
}

function header(plan: FixPlan, proposals: readonly Proposal[], approval: Approval | undefined, kind: 'diff' | 'snippets'): string {
  const lines = [`# ${PATCH_NOTICE}`];
  if (approval?.approved === true && approval.overridden) lines.push(`# Approved with override of: ${approval.overriddenFlags.join(', ')}`);
  if (kind === 'diff') for (const p of proposals) lines.push(`# ${p.summary}`);
  if (kind === 'diff' && plan.residual.length > 0) lines.push(`# Not fixed by this patch: ${plan.residual.map((r) => r.key).join('; ')}`);
  return `${lines.join('\n')}\n`;
}

export function renderPatch(ctx: RemediationContext, plan: FixPlan, approval?: Approval): RenderedPatch {
  const patched = applyOps(ctx.raw, collectOps(plan.proposals));

  const accepted: Proposal[] = [];
  const edits: TextEdit[] = [];
  const asSnippet: Proposal[] = [];
  for (const proposal of plan.proposals) {
    if (proposal.mode !== 'diff') {
      asSnippet.push(proposal);
      continue;
    }
    const rendered = renderPlans(ctx, proposal.textPlan);
    if (!rendered.ok || overlaps([...edits, ...rendered.edits])) {
      asSnippet.push(proposal);
      continue;
    }
    accepted.push(proposal);
    edits.push(...rendered.edits);
  }

  const files = applyEdits(ctx.sourceFiles, edits);
  const diffText = renderUnifiedDiff(files);
  const diff = diffText === '' ? null : { name: 'remediation.diff', text: `${header(plan, accepted, approval, 'diff')}${diffText}` };
  const snippets =
    asSnippet.length === 0
      ? null
      : {
          name: 'remediation.txt',
          text: `${header(plan, asSnippet, approval, 'snippets')}\n${asSnippet.map((p) => renderSnippet(ctx, p)).join('\n')}`,
        };
  return { diff, snippets, files, patched };
}
