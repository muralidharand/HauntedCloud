'use client';
import { OVERRIDABLE_FLAGS, type Flag, type Proposal, type Validation } from '@hauntedcloud/engine';
import { useMemo } from 'react';
import { BeforeAfterCard } from './BeforeAfterCard';
import { downloadText, patchFileName } from './download';
import { approve, checkFix, decoyFor, isCurrent, patchFor, planFor, residualDecoys, visibilityFor, type FixState } from './fix';
import { ApprovedDecoyRow, DecoyPanel } from './DecoyPanel';
import { stealthText } from './wording';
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
    case 'no-visibility-gain':
      return 'The change does not lower the stealth of the path, so it would not make the step visible.';
    case 'unlogged-trap':
      return 'A trap no log can see is no trap: the plan would not record a touch of the decoy.';
    case 'decoy-unwired':
      return 'The decoy would be recorded, but its alert route is not wired.';
    case 'decoy-changes-real':
      return 'The change alters something real (an edge, what is reachable or a crown jewel), so it is not a decoy.';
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

  const suggestion = useMemo(() => (fix === null || fix.selection.kind !== 'decoy' ? null : decoyFor(session, fix)), [session, fix?.selection, fix?.values]); // eslint-disable-line react-hooks/exhaustive-deps
  // The decoy group lists the residual steps of "Fix all" with the engine's suggestion for each; it is shown only when no fix is open.
  const names = useMemo(() => new Map(session.result.graph.nodes.map((n) => [n.id, n.name])), [session]);
  const idle = fix === null;
  const residualSuggestions = useMemo(() => (idle ? residualDecoys(session) : []), [session, idle]);

  if (session.remediation === null) {
    return (
      <div data-testid="fix-tab">
        <h3 className="text-lg font-semibold">Fix</h3>
        <p className="mt-2 text-sm text-text-muted">Fixes are not available for this plan.</p>
      </div>
    );
  }

  if (fix !== null && fix.selection.kind === 'visibility' && plan === null) {
    const reason = visibilityFor(session, fix)?.reason;
    return (
      <div data-testid="fix-tab" data-selection="visibility" className="grid gap-3">
        <h3 className="text-lg font-semibold">Make a step visible</h3>
        <p className="text-sm" data-testid="visibility-none">
          {reason === 'not-silent' ? 'This step is already recorded or its logging is unknown, so there is nothing to make visible.' : 'No change in the plan makes this step visible: the logging that would record it cannot be proven from the AWS documentation.'}
        </p>
        <button type="button" className={BUTTON} onClick={() => dispatch({ type: 'fix-reset' })} data-testid="fix-reset">
          Reset
        </button>
      </div>
    );
  }
  if (fix === null || plan === null) {
    const steps = session.result.minimalFixSet.steps.length;
    const silent = session.result.detection.paths.flatMap((p, index) =>
      p.steps.flatMap((s) => (s.logged === false ? [{ path: session.result.attackPaths[index]?.id ?? p.id, from: s.from, to: s.to, kind: s.kind }] : [])),
    );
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
        <section aria-label="Make steps visible" className="mt-6 grid gap-2" data-testid="make-visible-group">
          <h4 className="text-sm font-semibold">Make steps visible</h4>
          <p className="text-sm text-text-muted">
            Steps that no log in the plan records. These changes add logging only: they record the step, they do not alert anyone, do not stop it, and are never part of &quot;Fix all&quot;.
          </p>
          {silent.length === 0 ? <p className="text-sm text-text-muted">No step on a listed path is provably unlogged.</p> : null}
          <ul className="grid gap-2">
            {silent.map((s) => (
              <li key={`${s.path}-${s.from}-${s.to}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2 text-sm" data-testid="make-visible-step">
                <span className="min-w-0 break-words">
                  {s.path}: {s.kind} from {displayText(s.from)} to {displayText(s.to)}
                </span>
                <button type="button" className={BUTTON} onClick={() => dispatch({ type: 'fix-start', selection: { kind: 'visibility', key: `${s.from}|${s.to}` } })} data-testid="make-visible">
                  Make visible
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section aria-label="Decoys" className="mt-6 grid gap-2" data-testid="decoys-group">
          <h4 className="text-sm font-semibold">Decoys</h4>
          <p className="text-sm text-text-muted">
            For risk that stays after the fixes: a decoy on the route makes a touch recorded and raises an alarm. It does not close the route and is never part of &quot;Fix all&quot;.
          </p>
          {residualSuggestions.length === 0 ? <p className="text-sm text-text-muted">No step remains after &quot;Fix all&quot;, so there is no route to place a decoy on.</p> : null}
          <ul className="grid gap-2">
            {residualSuggestions.map((s) => (
              <li key={s.step} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2 text-sm" data-testid="decoy-step" data-status={s.status}>
                <span className="min-w-0 break-words">
                  {displayText(s.step.split('|').map((id) => names.get(id) ?? id).join(' to '))}: {s.status === 'rejected' ? 'not offered' : s.status === 'ready' ? 'a decoy is ready' : 'needs a value'}
                </span>
                <button type="button" className={BUTTON} onClick={() => dispatch({ type: 'fix-start', selection: { kind: 'decoy', key: s.step, decoyKind: s.kind } })} data-testid="decoy-open">
                  Review decoy
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }

  const validation = fix.validation;
  const current = validation !== null && isCurrent(plan, validation);
  const needsValues = plan.proposals.some((p) => p.status === 'needs-parameters');
  const rejected = plan.proposals.some((p) => p.status === 'rejected');
  const isDecoy = fix.selection.kind === 'decoy';
  const canCheck = plan.proposals.length > 0 && !needsValues && !rejected && plan.conflicts.length === 0;
  const flags = current ? validation.flags : [];
  const approved = fix.approval?.approved === true;
  const canApprove = current && flags.length === 0 && !approved;
  const canOverride = current && flags.length > 0 && flags.every((f) => OVERRIDABLE_FLAGS.includes(f)) && !approved;
  const isVisibility = fix.selection.kind === 'visibility';
  const alternatives = isVisibility ? (visibilityFor(session, fix)?.plans ?? []) : [];
  const title =
    fix.selection.kind === 'fixSet'
      ? 'Fix all: the minimal fix set'
      : fix.selection.kind === 'visibility'
        ? `Make visible: ${fix.selection.key.replace('|', ' to ')}`
        : fix.selection.kind === 'decoy'
          ? `Decoy: ${fix.selection.key.replace('|', ' to ')}`
          : `Fix: ${fix.selection.kind === 'choke' ? fix.selection.key : fix.selection.node}`;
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
      {isVisibility ? (
        <section aria-label="Ways to make the step visible" className="grid gap-2" data-testid="visibility-choices">
          <p className="text-sm text-text-muted">
            This adds logging only. It does not close the route, does not alert anyone and does not stop the step. The first choice is the cheapest.
          </p>
          <ul className="grid gap-1">
            {alternatives.map((alternative, index) => (
              <li key={alternative.digest + String(index)}>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="radio" name="visibility-plan" checked={fix.alt === index} onChange={() => dispatch({ type: 'fix-choose', alt: index })} data-testid="visibility-choice" />
                  <span>
                    {index === 0 ? 'Recommended: ' : 'Alternative: '}
                    {displayText(alternative.proposals[0]?.summary ?? '')}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {isDecoy && suggestion !== null ? (
        <DecoyPanel suggestion={suggestion} session={session} onValue={onValue} />
      ) : (
        <ul className="grid gap-3" data-testid="proposals">
          {plan.proposals.map((proposal) => (
            <ProposalCard key={proposal.id} proposal={proposal} onValue={onValue} />
          ))}
        </ul>
      )}

      {plan.conflicts.length > 0 ? (
        <div role="alert" className="text-sm" data-testid="fix-conflicts">
          {plan.conflicts.map((c) => (
            <p key={c.message}>{displayText(c.message)}</p>
          ))}
        </div>
      ) : null}

      <ResidualList residual={plan.residual} hardening={plan.hardening} onDecoy={(key, decoyKind) => dispatch({ type: 'fix-start', selection: { kind: 'decoy', key, decoyKind } })} />

      {plan.proposals.length > 0 && !rejected ? (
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
              {isVisibility
                ? validation.detection.listedPaths.map((l) => (
                    <p key={l.path} className="text-sm" data-testid="fix-stealth">
                      {displayText(l.path)}: {stealthText(l.stealthBefore)} before, {stealthText(l.stealthAfter)} after (silent steps {l.silentBefore} before, {l.silentAfter} after).
                    </p>
                  ))
                : null}
              {isDecoy && validation.decoy !== undefined ? (
                <p className="text-sm" data-testid="decoy-check">
                  Real edges changed: {validation.decoy.realEdgesChanged}. Real reachability changed: {validation.decoy.realReachabilityChange}.{' '}
                  {validation.decoy.detectedAtStep === null ? 'No log would record a touch.' : `A touch is recorded at step ${validation.decoy.detectedAtStep}.`}
                </p>
              ) : null}
              {validation.warnings.includes('no-subscriber') ? (
                <p className="text-sm" data-testid="decoy-no-subscriber">
                  Nobody is subscribed to the alert topic yet. This does not block approval.
                </p>
              ) : null}
              {!isVisibility && !isDecoy && validation.reachability.jewelsClosed.length === 0 ? (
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
          {isDecoy && suggestion !== null ? (
            <div className="grid gap-2" data-testid="decoys-approved">
              <p className="text-sm">The decoy closes no route and changes no attack path or fix. The maze marks it in the holder&apos;s room.</p>
              <ul aria-label="Approved decoys" className="grid gap-1">
                <ApprovedDecoyRow suggestion={suggestion} session={session} />
              </ul>
            </div>
          ) : (
            <BeforeAfterCard validation={validation} label={session.label} />
          )}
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
