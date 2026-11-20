'use client';
import type { DecoySuggestion } from '@hauntedcloud/engine';
import { useMemo } from 'react';
import type { ScanSession } from './load';
import { ParameterInput } from './ParameterInput';
import { PatchViewer } from './PatchViewer';
import { displayText } from './text';
import { alarmAtText, GAIN_TEXT, seenAtText } from './wording';

/** What each decoy kind is called on screen. Plain terms; the generator id is the key. */
const KIND_TEXT: Readonly<Record<string, string>> = { 'decoy-secret': 'Decoy secret' };

/** Why a decoy is not offered (the engine's reason code). */
const REJECTED_TEXT: Readonly<Record<string, string>> = {
  'unlogged-trap': 'A trap no log can see is no trap.',
  'decoy-unwired': 'The decoy would be recorded, but its alert route could not be shown to be wired.',
  'unverified-mapping': 'No verified log mapping covers the use of this decoy.',
  'provider-too-old': 'The plan allows an AWS provider that is too old for the alarm rule.',
  'name-collision': 'The name matches an existing resource.',
  'no-holder': 'The attacker holds no identity here that could read a decoy.',
  'trail-not-editable': 'The trail in the plan cannot be edited safely.',
  'already-covered': 'This route already has a decoy.',
};

interface DecoyPanelProps {
  suggestion: DecoySuggestion;
  session: ScanSession;
  onValue: (proposalId: string, name: string, value: string | string[]) => void;
}

/**
 * One decoy suggestion (decoys.md, "UI wording"): the holder, the name, what would be seen on every listed path before and after,
 * whether the alarm is wired, the caveats and the Terraform. Every number is the engine's; this file only says it in words.
 * Check and Approve are the shared ones of the Fix tab. A rejected suggestion has no actions, only its reason.
 */
export function DecoyPanel({ suggestion, session, onValue }: DecoyPanelProps) {
  const nameOf = useMemo(() => new Map(session.result.graph.nodes.map((n) => [n.id, n.name])), [session]);
  const stepsOf = useMemo(() => new Map(session.result.attackPaths.map((p) => [p.nodes.join('>'), p.steps.length])), [session]);
  const proposal = suggestion.plan.proposals[0];
  const holder = suggestion.holder === null ? 'no identity' : (nameOf.get(suggestion.holder) ?? suggestion.holder);
  const rejected = suggestion.status === 'rejected';
  const email = proposal?.parameters.find((p) => p.name === 'alertEmail');
  const subscribed = email?.value !== undefined && email.value !== '';
  return (
    <section aria-label="Decoy suggestion" className="grid gap-3 rounded-md border border-border bg-surface p-3" data-testid="decoy-panel" data-status={suggestion.status} data-kind={suggestion.kind}>
      <div>
        <h4 className="text-sm font-semibold">Decoy suggestion: {KIND_TEXT[suggestion.kind] ?? suggestion.kind}</h4>
        <p className="text-sm" data-testid="decoy-holder">
          Readable by {displayText(holder)}
        </p>
        {suggestion.name !== null ? (
          <p className="text-sm" data-testid="decoy-name">
            Name {displayText(suggestion.name)}
          </p>
        ) : null}
        <p className="text-sm text-text-muted">A decoy has no legitimate use and grants no access to anything real. It does not stop an attacker. It makes the touch recorded and raises an alarm.</p>
      </div>

      {rejected ? (
        <div role="status" className="grid gap-1 text-sm" data-testid="decoy-rejected" data-reason={suggestion.reason}>
          <p className="font-semibold">Not offered: {REJECTED_TEXT[suggestion.reason ?? ''] ?? suggestion.reason}</p>
          <p>{displayText(suggestion.text)}</p>
        </div>
      ) : (
        <>
          {suggestion.paths.length > 0 ? (
            <ul className="grid gap-2" aria-label="What would be seen" data-testid="decoy-paths">
              {suggestion.paths.map((path) => {
                const total = stepsOf.get(path.key) ?? path.decoyRoute.length - 1;
                return (
                  <li key={path.key} className="grid gap-0.5 text-sm" data-testid="decoy-path" data-path={path.id}>
                    <p className="font-semibold">{path.id}</p>
                    <p data-testid="decoy-seen-before">Before: {seenAtText(path.before.firstLoggedStep, total)}</p>
                    <p data-testid="decoy-seen-after">
                      After: {seenAtText(path.after.firstLoggedStep, total)} ({GAIN_TEXT[path.gain.logged]})
                    </p>
                    <p data-testid="decoy-alarm-before">Before: {alarmAtText(path.before.firstAlertedStep, total)}</p>
                    <p data-testid="decoy-alarm-after">
                      After: {alarmAtText(path.after.firstAlertedStep, total)} ({GAIN_TEXT[path.gain.alerted]})
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-text-muted" data-testid="decoy-no-paths">
              {suggestion.status === 'needs-parameters' ? 'Fill in the values below to see what would be seen.' : 'No listed path passes through the holder.'}
            </p>
          )}
          {suggestion.alertWired === true ? (
            <p className="text-sm font-semibold" data-testid="decoy-wired">
              Alarm wired
              {subscribed ? '' : '. Nobody is subscribed yet: add an alert email to be told.'}
            </p>
          ) : null}
          <ul className="grid gap-1 text-sm text-text-muted" aria-label="Caveats" data-testid="decoy-caveats">
            <li>EventBridge delivery is best effort, so an alarm can be missed.</li>
            <li>The generated secret value is kept in Terraform state like any secret value. This tool never reads or uses it.</li>
          </ul>
          {proposal !== undefined
            ? proposal.parameters.map((parameter) => <ParameterInput key={`${proposal.id}-${parameter.name}`} parameter={parameter} onChange={(value) => onValue(proposal.id, parameter.name, value)} />)
            : null}
          {proposal !== undefined ? <PatchViewer mode={proposal.mode} reason={proposal.modeReason} text={proposal.text} /> : null}
        </>
      )}
    </section>
  );
}

/** The row of an approved decoy: where it is recorded and where the alarm sounds (both from the engine). */
export function ApprovedDecoyRow({ suggestion, session }: { suggestion: DecoySuggestion; session: ScanSession }) {
  const holder = session.result.graph.nodes.find((n) => n.id === suggestion.holder)?.name ?? suggestion.holder ?? 'no identity';
  const alarm = suggestion.paths[0]?.after.firstAlertedStep ?? null;
  return (
    <li className="text-sm" data-testid="decoy-approved-row">
      {displayText(suggestion.name ?? 'decoy')} readable by {displayText(holder)}:{' '}
      {suggestion.detectedAtStep === null ? 'no log can see it' : `recorded at step ${suggestion.detectedAtStep}`}, {alarm === null ? 'no alarm' : `alarm at step ${alarm}`}
    </li>
  );
}
