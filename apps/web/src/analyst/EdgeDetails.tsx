'use client';

import type { Edge } from '@hauntedcloud/engine';
import type { Selection } from './state';
import { displayLine, displayText } from './text';

interface EdgeDetailsProps {
  edge: Edge;
  nameOf: (id: string) => string;
  onSelect: (selection: Selection) => void;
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

const loggedText = (logged: boolean | null): string => (logged === null ? 'unknown' : logged ? 'yes' : 'no');

export function EdgeDetails({ edge, nameOf, onSelect }: EdgeDetailsProps) {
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
        <Row label="Logged">{loggedText(edge.logged)}</Row>
        <Row label="Evidence file">
          {displayText(edge.evidence.file)}, {displayLine(edge.evidence.line)}
        </Row>
      </dl>
      <h4 className="mb-1 mt-4 text-sm font-semibold">Evidence statement</h4>
      <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-surface p-3 text-sm" data-testid="evidence-statement">
        {displayText(edge.evidence.statement)}
      </pre>
    </div>
  );
}
