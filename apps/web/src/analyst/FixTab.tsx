'use client';
import { OVERRIDABLE_FLAGS, type Flag, type Proposal, type Validation } from '@hauntedcloud/engine';
import { useMemo } from 'react';
import { BeforeAfterCard } from './BeforeAfterCard';
import { downloadText, patchFileName } from './download';
import { approve, checkFix, isCurrent, patchFor, planFor, type FixState } from './fix';
import type { ScanSession } from './load';
import { ParameterInput } from './ParameterInput';
import { PatchViewer } from './PatchViewer';
import { ResidualList } from './ResidualList';
import type { Action } from './state';
import { displayText } from './text';

interface FixTabProps {
  session: ScanSession;
  fix: FixState | null;
  dispatch: (action: Action) => void;
}

const BUTTON = 'min-h-11 rounded-md border border-border bg-surface-raised px-3 text-sm hover:border-accent disabled:cursor-not-allowed disabled:opacity-50';

function flagText(flag: Flag, validation: Validation): string {
  switch (flag) {
    case 'opens-path':
      return `The fix opens a route: ${validation.reachability.newlyReachable.map(displayText).join(', ')} become reachable from the internet.`;
    case 'breaks-required-access':
      return `The fix removes access the workload needs: ${validation.requiredAccess.broken.map((r) => `${r.from} ${r.kind} ${r.to}`).join('; ')}.`;
    case 'unresolved-parameters':
      return 'A value is still needed before the fix can be checked.';
    case 'invalid-patch':
      return `The patched model could not be scanned: ${displayText(validation.message ?? 'unknown error')}`;
  }
}

function ProposalCard({ proposal, onValue }: { proposal: Proposal; onValue: (proposalId: string, name: string, value: string | string[]) => void }) {
  return (
    <li className="grid gap-3 rounded-md border border-border bg-surface p-3" data-testid="proposal" data-generator={proposal.generator} data-status={proposal.status}>
      <div>
        <p className="text-sm font-semibold" data-testid="proposal-summary">
          {displayText(proposal.summary)}
        </p>
        <p className="text-sm text-text-muted">
          Rule {displayText(proposal.rule)}, change to {displayText(proposal.target)}
        </p>
      </div>
      {proposal.parameters.map((parameter) => (
        <ParameterInput key={`${proposal.id}-${parameter.name}`} parameter={parameter} onChange={(value) => onValue(proposal.id, parameter.name, value)} />
      ))}
      <PatchViewer mode={proposal.mode} reason={proposal.modeReason} text={proposal.text} />
    </li>
  );
}

/**
 * Detect, trace, defend, validate. The engine proposes the fix (a diff or a snippet), the user reviews it and fills in
 * values, "Check fix" re-scans the exact patch, and Approve unlocks the result. Approval needs a check of the
 * current patch: any edit makes the earlier check out of date. Nothing here changes a file or an account.
 */
export function FixTab({ session, fix, dispatch }: FixTabProps) {
  const plan = useMemo(() => (fix === null ? null : planFor(session, fix)), [session, fix?.selection, fix?.values]); // eslint-disable-line react-hooks/exhaustive-deps
  const patch = useMemo(() => (plan === null || fix === null ? null : patchFor(session, plan, fix.approval)), [session, plan, fix?.approval]); // eslint-disable-line react-hooks/exhaustive-deps

  if (session.remediation === null) {
    return (
      <div data-testid="fix-tab">
        <h3 className="text-lg font-semibold">Fix</h3>
        <p className="mt-2 text-sm text-text-muted">Fixes are not available for this plan.</p>
      </div>
    );
  }

  if (fix === null || plan === null) {
    const steps = session.result.minimalFixSet.steps.length;
    return (
      <div data-testid="fix-tab">
        <h3 className="text-lg font-semibold">Fix</h3>
        <p className="mt-2 text-sm text-text-muted" data-testid="fix-hint">
          Select a choke point edge and press &quot;Fix this&quot;, or fix the whole minimal fix set at once. Nothing is changed in your files or in any cloud account: the result is a patch you review.
        </p>
        <button
          type="button"
          className={`${BUTTON} mt-3`}
          disabled={steps === 0}
          onClick={() => dispatch({ type: 'fix-start', selection: { kind: 'fixSet' } })}
          data-testid="fix-all"
        >
          Fix all (minimal fix set)
        </button>
        {steps === 0 ? <p className="mt-2 text-sm text-text-muted">No route from the internet to a crown jewel was found, so there is nothing to fix.</p> : null}
      </div>
    );
  }

  const validation = fix.validation;
  const current = validation !== null && isCurrent(plan, validation);
  const needsValues = plan.proposals.some((p) => p.status === 'needs-parameters');
  const canCheck = plan.proposals.length > 0 && !needsValues && plan.conflicts.length === 0;
  const flags = current ? validation.flags : [];
  const approved = fix.approval?.approved === true;
  const canApprove = current && flags.length === 0 && !approved;
  const canOverride = current && flags.length > 0 && flags.every((f) => OVERRIDABLE_FLAGS.includes(f)) && !approved;
  const title = fix.selection.kind === 'fixSet' ? 'Fix all: the minimal fix set' : `Fix: ${fix.selection.kind === 'choke' ? fix.selection.key : fix.selection.node}`;
  const onValue = (proposalId: string, name: string, value: string | string[]): void => dispatch({ type: 'fix-set-value', proposalId, name, value });

  const check = (): void => {
    const result = checkFix(session, plan);
    if (result !== null) dispatch({ type: 'fix-check', validation: result });
  };
  const doApprove = (override: boolean): void => {
    if (validation === null) return;
    const approval = approve(plan, validation, override);
    dispatch({ type: 'fix-approve', approval, removedEdgeIds: validation.edges.removed });
  };

  return (
    <div data-testid="fix-tab" data-selection={fix.selection.kind} className="grid gap-4">
      <h3 className="break-words text-lg font-semibold" data-testid="fix-title">
        {displayText(title)}
      </h3>

      {plan.proposals.length === 0 && plan.residual.length === 0 ? <p className="text-sm text-text-muted">Nothing to fix for this selection.</p> : null}

      <ul className="grid gap-3" data-testid="proposals">
        {plan.proposals.map((proposal) => (
          <ProposalCard key={proposal.id} proposal={proposal} onValue={onValue} />
        ))}
      </ul>

      {plan.conflicts.length > 0 ? (
        <div role="alert" className="text-sm" data-testid="fix-conflicts">
          {plan.conflicts.map((c) => (
            <p key={c.message}>{displayText(c.message)}</p>
          ))}
        </div>
      ) : null}

      <ResidualList residual={plan.residual} hardening={plan.hardening} />

      {plan.proposals.length > 0 ? (
        <section aria-label="Check and approve" className="grid gap-3">
          {needsValues ? <p className="text-sm text-text-muted">Fill in the values above, then check the fix.</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} onClick={check} disabled={!canCheck} data-testid="fix-check">
              Check fix
            </button>
            <button type="button" className={BUTTON} onClick={() => doApprove(false)} disabled={!canApprove} data-testid="fix-approve">
              Approve
            </button>
          </div>

          {validation === null ? (
            <p className="text-sm text-text-muted" data-testid="fix-unchecked">
              Not checked yet. &quot;Check fix&quot; re-scans the patched model; Approve stays off until a check of this exact patch passes.
            </p>
          ) : !current ? (
            <p className="text-sm" role="status" data-testid="fix-stale">
              The patch changed since the last check: out of date, check again.
            </p>
          ) : (
            <div className="grid gap-2" data-testid="fix-preview" role="status">
              <p className="text-sm">
                Check result: {flags.length === 0 ? 'no problems found' : 'problems found'}. Crown jewels reachable: {validation.reachability.jewelsBefore.length} before, {validation.reachability.jewelsAfter.length} after.
              </p>
              {validation.reachability.jewelsClosed.length === 0 ? (
                <p className="text-sm" data-testid="fix-closes-nothing">
                  This fix closes no route to a crown jewel. It may still reduce risk, but the paths stay.
                </p>
              ) : null}
              {flags.map((flag) => (
                <p key={flag} className="text-sm font-semibold" data-testid={`fix-flag-${flag}`}>
                  {flagText(flag, validation)}
                </p>
              ))}
              {validation.warnings.includes('adds-edge') ? (
                <p className="text-sm" data-testid="fix-warning-adds-edge">
                  Warning: the fix adds edges to the graph ({validation.edges.added.length}). This does not block approval.
                </p>
              ) : null}
            </div>
          )}

          {canOverride ? (
            <div className="grid gap-2 rounded-md border border-border p-3" data-testid="fix-override">
              <p className="text-sm">Approving a fix with these problems is your decision. The patch will say it was approved with an override.</p>
              <button type="button" className={BUTTON} onClick={() => doApprove(true)} data-testid="fix-approve-anyway">
                Approve anyway
              </button>
            </div>
          ) : null}
          {current && flags.length > 0 && !canOverride ? <p className="text-sm">These problems cannot be overridden. Change the fix and check again.</p> : null}
          {fix.approval !== null && !fix.approval.approved ? (
            <p className="text-sm" role="alert" data-testid="fix-refused">
              Not approved: {fix.approval.reason === 'stale-validation' ? 'the check is out of date' : 'the check found problems'}.
            </p>
          ) : null}
        </section>
      ) : null}

      {approved && validation !== null ? (
        <section aria-label="Approved" className="grid gap-3" data-testid="fix-approved">
          <p className="text-sm font-semibold">
            Approved{fix.approval?.approved === true && fix.approval.overridden ? ` with an override of: ${fix.approval.overriddenFlags.join(', ')}` : ''}. The graph marks the removed edges.
          </p>
          <BeforeAfterCard validation={validation} label={session.label} />
          {plan.residual.length > 0 ? <p className="text-sm">Some steps remain (listed above): the result is not a full fix.</p> : null}
        </section>
      ) : null}

      {patch !== null && (patch.diff !== null || patch.snippets !== null) ? (
        <div className="flex flex-wrap gap-2">
          {patch.diff !== null ? (
            <button type="button" className={BUTTON} data-testid="fix-download-diff" onClick={() => downloadText(patchFileName(session.label, 'diff'), (patch.diff as { text: string }).text)}>
              Download patch (.diff)
            </button>
          ) : null}
          {patch.snippets !== null ? (
            <button type="button" className={BUTTON} data-testid="fix-download-snippets" onClick={() => downloadText(patchFileName(session.label, 'txt'), (patch.snippets as { text: string }).text)}>
              Download snippets (.txt)
            </button>
          ) : null}
        </div>
      ) : null}

      <div>
        <button type="button" className={BUTTON} onClick={() => dispatch({ type: 'fix-reset' })} data-testid="fix-reset">
          Reset
        </button>
      </div>
    </div>
  );
}
