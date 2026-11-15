/**
 * Mode and text of one proposal: a unified diff against the `.tf` file when the editors can make every edit
 * safely, otherwise a labelled snippet with the reason.
 */
import type { RemediationContext } from '../context';
import type { ModeReason, Proposal } from '../types';
import { applyEdits, renderPlans } from './render-plan';
import { renderSnippet } from './snippet';
import { renderUnifiedDiff } from './unified-diff';

export interface RenderedProposal {
  mode: 'diff' | 'snippet';
  modeReason?: ModeReason;
  text: string;
}

export function renderProposalText(ctx: RemediationContext, proposal: Proposal): RenderedProposal {
  const snippet = (reason: ModeReason): RenderedProposal => ({ mode: 'snippet', modeReason: reason, text: renderSnippet(ctx, proposal) });
  // A proposal that still needs a value is shown with placeholders, as a snippet, whatever the files hold.
  if (proposal.status === 'needs-parameters') return snippet('no-value');
  try {
    const rendered = renderPlans(ctx, proposal.textPlan);
    if (!rendered.ok) return snippet(rendered.reason);
    return { mode: 'diff', text: renderUnifiedDiff(applyEdits(ctx.sourceFiles, rendered.edits)) };
  } catch {
    // An editor bug must never break the proposal: show the snippet.
    return snippet('not-editable');
  }
}
