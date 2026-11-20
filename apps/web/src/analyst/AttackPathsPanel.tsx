'use client';
import { edgeKey } from '@hauntedcloud/engine';
import { useMemo } from 'react';
import { AlertBadge, LoggedBadge } from './EdgeDetails';
import type { ScanSession } from './load';
import type { Selection } from './state';
import { displayText } from './text';
import { alarmText, firstSeenText, labelText, stealthText } from './wording';

export interface AttackPathsPanelProps {
  session: ScanSession;
  selection: Selection | null;
  /** Select the edge of a step (the Details tab shows its badge). */
  onSelect?: (selection: Selection) => void;
  /** Start "Make steps visible" for one silent step (`from|to`). */
  onMakeVisible?: (key: string) => void;
}

/**
 * The engine's listed attack paths with their detection coverage: stealth, label, "first seen at step N of M" and, per
 * step, Logged / Not logged / Unknown with the log sources or the reason as text. Every value is the engine's.
 */
export function AttackPathsPanel({ session, onSelect, onMakeVisible }: AttackPathsPanelProps) {
  const { attackPaths, detection } = session.result;
  const nameOf = useMemo(() => new Map(session.result.graph.nodes.map((n) => [n.id, n.name])), [session]);
  const edges = useMemo(() => new Map(detection.edges.map((d) => [d.key, d])), [detection]);
  return (
    <div data-testid="panel-attack-paths" data-source={session.label}>
      <h3 className="text-lg font-semibold">Attack paths</h3>
      {attackPaths.length === 0 ? (
        <p className="mt-2 text-sm text-text-muted" data-testid="no-paths">
          No route from the internet to a crown jewel was found.
        </p>
      ) : (
        <ul className="mt-3 grid gap-4">
          {attackPaths.map((path, index) => {
            const d = detection.paths[index];
            const label = d === undefined ? null : labelText(d.label);
            return (
              <li key={path.id} className="rounded-md border border-border bg-surface p-3" data-testid="attack-path" data-path={path.id}>
                <p className="break-words text-sm font-semibold">
                  {path.id}: {displayText(nameOf.get(path.entryPoint) ?? path.entryPoint)} to {displayText(nameOf.get(path.jewel) ?? path.jewel)}
                </p>
                <p className="text-sm text-text-muted">
                  Weight {path.totalWeight}, risk {path.risk.score}, {path.confidence}
                </p>
                {d !== undefined ? (
                  <div className="mt-1 grid gap-0.5 text-sm" data-testid="path-detection">
                    <p data-testid="path-stealth">{stealthText(d.stealth)}</p>
                    {label !== null ? <p data-testid="path-label">{label}</p> : null}
                    <p data-testid="path-first-seen">{firstSeenText(d)}</p>
                    <p data-testid="path-alarm">{alarmText(d)}</p>
                  </div>
                ) : null}
                <ol className="mt-2 grid gap-2" aria-label={`Steps of ${path.id}`}>
                  {path.steps.map((step, i) => {
                    const detectionStep = d?.steps[i];
                    const first = step.edges[0];
                    const key = first === undefined ? '' : edgeKey({ from: step.from, to: step.to, kind: first.kind });
                    return (
                      <li key={`${step.from}>${step.to}`} className="text-sm" data-testid="path-step" data-step={i + 1} data-logged={step.logged === null ? 'unknown' : String(step.logged)}>
                        <p className="break-words">
                          <span className="font-semibold">Step {i + 1}:</span> {step.edges.map((e) => e.kind).join(' + ')} from {displayText(nameOf.get(step.from) ?? step.from)} to{' '}
                          {displayText(nameOf.get(step.to) ?? step.to)}
                        </p>
                        <p>
                          <LoggedBadge logged={step.logged} sources={detectionStep?.sources ?? []} reason={detectionStep?.reason ?? 'unverified-mapping'} />
                          <AlertBadge alerts={detectionStep?.alerts ?? []} />
                        </p>
                        <div className="mt-1 flex flex-wrap gap-2">
                          {onSelect !== undefined && key !== '' && edges.has(key) ? (
                            <button
                              type="button"
                              className="min-h-11 rounded-md border border-border px-3 text-sm hover:border-accent"
                              onClick={() => onSelect({ kind: 'edge', id: key })}
                              data-testid="step-select"
                            >
                              Show edge details
                            </button>
                          ) : null}
                          {onMakeVisible !== undefined && step.logged === false && session.remediation !== null ? (
                            <button
                              type="button"
                              className="min-h-11 rounded-md border border-border px-3 text-sm hover:border-accent"
                              onClick={() => onMakeVisible(`${step.from}|${step.to}`)}
                              data-testid="step-make-visible"
                            >
                              Make this step visible
                            </button>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
