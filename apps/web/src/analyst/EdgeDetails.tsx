'use client';

import { stepKey, type ChokeStep, type Edge, type EdgeDetection, type Reason, type SourceId, type StepAlert } from '@hauntedcloud/engine';
import { ALERT_BADGE, REASON_TEXT, loggedBadge, sourcesText } from './wording';
import type { Selection } from './state';
import { displayLine, displayText } from './text';

interface EdgeDetailsProps {
  edge: Edge;
  /** The engine's detection result for this edge (sources, alerts, reason), if the scan has one. */
  detection?: EdgeDetection | undefined;
  /** The alert of the step this edge belongs to (engine value), or null. */
  alert?: StepAlert | null;
  nameOf: (id: string) => string;
  onSelect: (selection: Selection) => void;
  /** The engine's choke point step that lists this edge, if any (session.chokeByEdgeId). */
  choke?: ChokeStep | undefined;
  /** True when this edge belongs to a step of the engine's minimal fix set. */
  inFixSet?: boolean;
  /** The engine step that lists this edge (a choke point or a step of the minimal fix set): what "Fix this" starts from. */
  fixStep?: ChokeStep | undefined;
  /** True when an approved fix removes this edge. */
  removed?: boolean;
  onFix?: (stepKey: string) => void;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-2 py-1.5">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm">{children}</dd>
    </div>
  );
}

function NodeLink({ id, nameOf, onSelect }: { id: string; nameOf: (id: string) => string; onSelect: (s: Selection) => void }) {
  return (
    <button
      type="button"
      onClick={() => onSelect({ kind: 'node', id })}
      className="min-h-11 rounded-md border border-border px-3 py-1.5 text-left text-sm hover:border-accent"
    >
      {displayText(nameOf(id))} <span className="text-text-muted">({id})</span>
    </button>
  );
}

/** The logged badge: an icon shape and the words. Its sources and reason are text next to it; colour carries nothing. */
export function LoggedBadge({ logged, sources, reason }: { logged: boolean | null; sources: readonly SourceId[]; reason: Reason }) {
  const badge = loggedBadge(logged);
  return (
    <span data-testid="logged-badge" data-logged={logged === null ? 'unknown' : String(logged)}>
      <span className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 font-semibold">
        <span aria-hidden="true">{badge.icon}</span>
        {badge.text}
      </span>{' '}
      <span className="text-text-muted" data-testid="logged-detail">
        {logged === true ? sourcesText(sources) : REASON_TEXT[reason]}
      </span>
    </span>
  );
}

/** A separate text badge: GuardDuty may alert. It never changes the logged state. */
export function AlertBadge({ alerts }: { alerts: readonly string[] }) {
  if (alerts.length === 0) return null;
  return (
    <span className="ml-2 inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5" data-testid="alert-badge">
      {ALERT_BADGE}: {alerts.map(displayText).join(', ')}
    </span>
  );
}

/** The step's alert from the engine: a wired decoy alarm or a verified GuardDuty row. Separate from Logged. */
export function alertText(alert: StepAlert | null | undefined): string {
  if (alert === null || alert === undefined) return 'No alarm';
  return alert.basis === 'alarm' ? 'Alarm wired for this step' : `May alert: ${alert.families.map(displayText).join(', ')}`;
}

export function EdgeDetails({ edge, detection, alert = null, nameOf, onSelect, choke, inFixSet = false, fixStep, removed = false, onFix }: EdgeDetailsProps) {
  return (
    <div data-testid="edge-details">
      <h3 className="text-lg font-semibold">
        Edge: <span data-testid="details-name">{edge.kind}</span>
      </h3>
      <dl className="divide-y divide-border">
        <Row label="From">
          <NodeLink id={edge.from} nameOf={nameOf} onSelect={onSelect} />
        </Row>
        <Row label="To">
          <NodeLink id={edge.to} nameOf={nameOf} onSelect={onSelect} />
        </Row>
        <Row label="Kind">{edge.kind}</Row>
        <Row label="Weight">{edge.weight}</Row>
        <Row label="Confidence">{edge.confidence}</Row>
        <Row label="Technique">{displayText(edge.technique) || 'none'}</Row>
        <Row label="Logged">
          <LoggedBadge logged={detection?.logged ?? edge.logged} sources={detection?.sources ?? []} reason={detection?.reason ?? 'unverified-mapping'} />
          {detection !== undefined ? <AlertBadge alerts={detection.alerts} /> : null}
        </Row>
        <Row label="Alarm">
          <span data-testid="edge-alarm">{alertText(alert)}</span>
        </Row>
        <Row label="Evidence file">
          {displayText(edge.evidence.file)}, {displayLine(edge.evidence.line)}
        </Row>
      </dl>
      <h4 className="mb-1 mt-4 text-sm font-semibold">Evidence statement</h4>
      <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-surface p-3 text-sm" data-testid="evidence-statement">
        {displayText(edge.evidence.statement)}
      </pre>
      {removed ? (
        <p className="mt-4 text-sm font-semibold" data-testid="edge-removed">
          Removed by the approved fix (shown dashed and faded in the graph).
        </p>
      ) : null}
      {choke || inFixSet ? (
        <section className="mt-4" aria-label="Choke point" data-testid="choke-details">
          <h4 className="mb-1 text-sm font-semibold">Choke point</h4>
          {choke ? (
            <dl className="divide-y divide-border">
              <Row label="Closes">
                <span data-testid="choke-label">{choke.label}</span>
              </Row>
              <Row label="Fix cost">
                <span data-testid="choke-cost">{choke.fixCost}</span> (rule <span data-testid="choke-rule">{choke.rule}</span>)
              </Row>
              <Row label="Fix">{displayText(choke.fix)}</Row>
              <Row label="Why this cost">{displayText(choke.reason)}</Row>
            </dl>
          ) : null}
          {inFixSet ? (
            <p className="mt-2 text-sm" data-testid="fix-set-note">
              In the minimal fix set
            </p>
          ) : null}
          {fixStep && onFix ? (
            <button
              type="button"
              onClick={() => onFix(stepKey(fixStep))}
              data-testid="fix-this"
              className="mt-3 min-h-11 rounded-md border border-border bg-surface-raised px-3 text-sm hover:border-accent"
            >
              Fix this
            </button>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
