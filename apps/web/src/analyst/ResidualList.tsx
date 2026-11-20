'use client';
import type { Proposal, ResidualStep } from '@hauntedcloud/engine';
import { decoyKeyOf } from './fix';
import { PatchViewer } from './PatchViewer';
import { displayText } from './text';

const WHY: Record<string, string> = {
  guidance: 'This fix changes how the system is built, so no patch is generated.',
  'not-editable': 'A patch could not be made safely for this step.',
  'no-source': 'The Terraform attribute behind this step could not be identified.',
  'not-splittable': 'The permission is granted by a wildcard action, so it cannot be split out safely.',
  'unsupported-finding': 'No generator handles this finding.',
};

/**
 * Steps the fix does not close. They stay a risk; the engine lists what reduces it. Mitigations that are not
 * available yet say "planned": they are text only.
 */
export function ResidualList({
  residual,
  hardening = [],
  onDecoy,
}: {
  residual: readonly ResidualStep[];
  hardening?: readonly Proposal[];
  /** Open the decoy suggestion of a residual step (`from|to`, generator id). */
  onDecoy?: (key: string, decoyKind: string) => void;
}) {
  if (residual.length === 0) return null;
  return (
    <section aria-label="Risk that remains" data-testid="residual-list" className="grid gap-3">
      <h4 className="text-sm font-semibold">Risk that remains ({residual.length})</h4>
      <p className="text-sm text-text-muted">These steps are not closed by the generated fixes. Do not treat the result as fully fixed.</p>
      <ul className="grid gap-3">
        {residual.map((step) => (
          <li key={step.key} className="rounded-md border border-border bg-surface p-3" data-testid="residual-step">
            <p className="break-words text-sm font-semibold" data-testid="residual-key">
              {displayText(step.key)}
            </p>
            <p className="text-sm text-text-muted">
              Rule {displayText(step.rule)}: {displayText(WHY[step.why] ?? step.why)}
            </p>
            <p className="mt-1 text-sm">{displayText(step.fix)}</p>
            <ul className="mt-2 grid gap-1" aria-label="Mitigations">
              {step.mitigations.map((m, index) => (
                <li key={index} className="text-sm" data-testid={`mitigation-${m.kind}`}>
                  <span className="font-semibold">{m.kind === 'hardening' ? 'Hardening' : m.kind === 'monitoring' ? 'Monitoring' : 'Decoy'}</span>
                  : {displayText(m.text)}
                  {m.kind === 'decoy' && m.available && onDecoy !== undefined ? (
                    <button
                      type="button"
                      className="ml-2 min-h-11 rounded-md border border-border bg-surface-raised px-3 text-sm hover:border-accent"
                      onClick={() => onDecoy(decoyKeyOf(step.key), m.ref)}
                      data-testid="residual-review-decoy"
                    >
                      Review decoy
                    </button>
                  ) : null}
                  {m.proposalId !== undefined ? (() => {
                    const proposal = hardening.find((h) => h.id === m.proposalId);
                    return proposal === undefined ? null : (
                      <div className="mt-2">
                        <p className="text-sm text-text-muted">This change lowers the risk of the step but does not close it. It is not part of the approved fix.</p>
                        <PatchViewer mode={proposal.mode} reason={proposal.modeReason} text={proposal.text} testId="hardening-patch" />
                      </div>
                    );
                  })() : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
