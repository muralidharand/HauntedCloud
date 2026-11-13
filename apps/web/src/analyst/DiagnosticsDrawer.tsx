'use client';

import { Dialog } from './Dialog';
import type { ScanSession, UiDiagnostic } from './load';
import { displayText } from './text';

interface DiagnosticsDrawerProps {
  open: boolean;
  onClose: () => void;
  session: ScanSession;
  failure: { label: string; diagnostics: UiDiagnostic[] } | null;
}

function DiagnosticList({ items }: { items: UiDiagnostic[] }) {
  return (
    <ul className="grid gap-2">
      {items.map((d, i) => (
        <li key={i} className="rounded-md border border-border bg-surface p-3 text-sm" data-testid="diagnostic" data-severity={d.severity}>
          <p>
            <span className={d.severity === 'error' ? 'font-semibold text-critical' : 'font-semibold'}>{d.severity}</span>
            {d.code ? <span className="text-text-muted"> [{d.code}]</span> : null}
            {': '}
            {displayText(d.message)}
          </p>
          {d.file || d.line ? (
            <p className="mt-1 text-text-muted">
              {displayText(d.file ?? '')}
              {d.line ? `, line ${d.line}` : ''}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function CountList({ counts }: { counts: Record<string, number> }) {
  const entries = Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (entries.length === 0) return <p className="text-sm text-text-muted">None</p>;
  return (
    <ul className="text-sm">
      {entries.map(([type, count]) => (
        <li key={type}>
          {displayText(type)}: {count}
        </li>
      ))}
    </ul>
  );
}

export function DiagnosticsDrawer({ open, onClose, session, failure }: DiagnosticsDrawerProps) {
  const { diagnostics, skipped } = session;
  const parser = diagnostics.filter((d) => d.origin === 'parser');
  const build = diagnostics.filter((d) => d.origin === 'build');
  const nothing =
    !failure &&
    diagnostics.length === 0 &&
    Object.keys(skipped.unsupported).length === 0 &&
    Object.keys(skipped.context).length === 0;

  return (
    <Dialog open={open} onClose={onClose} title="Diagnostics" variant="drawer" testId="diagnostics-drawer">
      <div className="grid gap-5">
        {failure ? (
          <section aria-label="Last load failed" data-testid="diagnostics-failure">
            <h3 className="mb-2 text-sm font-semibold">
              Could not load <span className="break-all">{displayText(failure.label)}</span>
            </h3>
            <p className="mb-2 text-sm text-text-muted">The previous graph is still shown.</p>
            <DiagnosticList items={failure.diagnostics} />
          </section>
        ) : null}

        {nothing ? <p className="text-sm" data-testid="diagnostics-empty">No diagnostics and nothing skipped for {displayText(session.label)}.</p> : null}

        {parser.length > 0 ? (
          <section aria-label="Parser diagnostics">
            <h3 className="mb-2 text-sm font-semibold">Parser errors and warnings ({parser.length})</h3>
            <DiagnosticList items={parser} />
          </section>
        ) : null}

        {build.length > 0 ? (
          <section aria-label="Build warnings">
            <h3 className="mb-2 text-sm font-semibold">Build warnings ({build.length})</h3>
            <DiagnosticList items={build} />
          </section>
        ) : null}

        <section aria-label="Skipped resource types">
          <h3 className="mb-2 text-sm font-semibold">Skipped resource types</h3>
          <h4 className="text-sm text-text-muted">Unsupported (warned about)</h4>
          <CountList counts={skipped.unsupported} />
          <h4 className="mt-2 text-sm text-text-muted">Context only (not part of the graph)</h4>
          <CountList counts={skipped.context} />
        </section>
      </div>
    </Dialog>
  );
}
