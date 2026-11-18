'use client';
import type { Validation } from '@hauntedcloud/engine';
import { displayText } from './text';
import { stealthText } from './wording';

function Row({ label, testId, children }: { label: string; testId: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[11rem_1fr] gap-2 py-1.5">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm" data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

const change = (before: number, after: number): string => `${before} before, ${after} after`;

/**
 * The proof: what the re-scan of the patched model found. Every number is the engine's; nothing is computed here.
 * Paths that are listed before and not after are struck through and also say "removed", so the change is in the text.
 */
export function BeforeAfterCard({ validation, label }: { validation: Validation; label: string }) {
  const { reachability, exposedSensitivity, blastRadius, minCut, listedPaths, requiredAccess, edges } = validation;
  return (
    <section aria-label="Before and after" data-testid="before-after" data-source={label} className="rounded-md border border-border bg-surface p-4">
      <h4 className="text-sm font-semibold">Before and after the fix</h4>
      <dl className="mt-2 divide-y divide-border">
        <Row label="Crown jewels reachable" testId="ba-jewels">
          {change(reachability.jewelsBefore.length, reachability.jewelsAfter.length)}
        </Row>
        <Row label="Closed crown jewels" testId="ba-jewels-closed">
          {reachability.jewelsClosed.length === 0 ? 'none' : reachability.jewelsClosed.map(displayText).join(', ')}
        </Row>
        <Row label="Exposed sensitivity" testId="ba-sensitivity">
          {change(exposedSensitivity.before, exposedSensitivity.after)}
        </Row>
        <Row label="Reached from the internet" testId="ba-blast">
          {change(blastRadius.before.nodeCount, blastRadius.after.nodeCount)} nodes; {change(blastRadius.before.crownJewelCount, blastRadius.after.crownJewelCount)} crown jewels
        </Row>
        <Row label="Cost of the cheapest cut" testId="ba-mincut">
          {change(minCut.before, minCut.after)}
        </Row>
        <Row label="Required access" testId="ba-required">
          {requiredAccess.intact ? 'intact' : `broken: ${requiredAccess.broken.map((r) => `${r.from} ${r.kind} ${r.to}`).join('; ')}`}
        </Row>
        <Row label="Steps not logged" testId="ba-silent">
          {change(validation.detection.silentStepsBefore, validation.detection.silentStepsAfter)} (listed paths)
        </Row>
        <Row label="Stealth by path" testId="ba-stealth">
          {validation.detection.listedPaths.length === 0
            ? 'no listed path remains'
            : validation.detection.listedPaths.map((l) => `${l.path}: ${stealthText(l.stealthBefore)} before, ${stealthText(l.stealthAfter)} after`).join('; ')}
        </Row>
        <Row label="Edges removed" testId="ba-edges-removed">
          {edges.removed.length}
        </Row>
      </dl>
      <h5 className="mt-3 text-sm font-semibold">
        Attack paths listed: <span data-testid="ba-paths">{change(listedPaths.before.length, listedPaths.after.length)}</span>
      </h5>
      <ul className="mt-1 grid gap-1" data-testid="ba-path-list">
        {listedPaths.removed.map((path) => (
          <li key={`r-${path}`} className="break-words text-sm" data-testid="ba-path-removed">
            <del>{displayText(path)}</del> <strong>removed</strong>
          </li>
        ))}
        {listedPaths.added.map((path) => (
          <li key={`a-${path}`} className="break-words text-sm" data-testid="ba-path-added">
            {displayText(path)} <strong>newly listed</strong>
          </li>
        ))}
        {listedPaths.removed.length === 0 && listedPaths.added.length === 0 ? <li className="text-sm text-text-muted">No listed path changed.</li> : null}
      </ul>
      {reachability.newlyReachable.length > 0 ? (
        <p className="mt-3 text-sm" data-testid="ba-newly-reachable" role="alert">
          Newly reachable from the internet: {reachability.newlyReachable.map(displayText).join(', ')}
        </p>
      ) : null}
      {validation.warnings.includes('adds-edge') ? (
        <div className="mt-3 text-sm" data-testid="ba-warning-adds-edge">
          <p className="font-semibold">Warning: the fix adds edges (this does not block approval)</p>
          <ul className="mt-1 list-disc pl-5">
            {edges.added.map((edge) => (
              <li key={edge} className="break-words">
                {displayText(edge)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
