'use client';

import type { ScanSession } from './load';

interface SummaryStripProps {
  session: ScanSession;
  onOpenDiagnostics: () => void;
}

function Count({ label, value, testId }: { label: string; value: number; testId: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

export function SummaryStrip({ session, onOpenDiagnostics }: SummaryStripProps) {
  const { meta } = session.result;
  const errors = session.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = session.diagnostics.filter((d) => d.severity === 'warning').length;

  return (
    <section aria-label="Summary" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-border bg-surface px-4 py-2">
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        <Count label="Nodes" value={meta.nodeCount} testId="count-nodes" />
        <Count label="Edges" value={meta.edgeCount} testId="count-edges" />
        <Count label="Entry points" value={session.entryPoints.size} testId="count-entry-points" />
        <Count label="Crown jewels" value={session.crownJewels.size} testId="count-crown-jewels" />
      </dl>
      <button
        type="button"
        onClick={onOpenDiagnostics}
        data-testid="open-diagnostics"
        className="min-h-11 rounded-md border border-border bg-surface-raised px-3 text-sm hover:border-accent"
      >
        Diagnostics: {errors} {errors === 1 ? 'error' : 'errors'}, {warnings} {warnings === 1 ? 'warning' : 'warnings'}
      </button>
    </section>
  );
}
