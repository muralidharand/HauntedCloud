'use client';

import { edgeKey, type Edge, type Node } from '@hauntedcloud/engine';
import type { ScanSession } from './load';
import type { Selection } from './state';
import { displayLine, displayText, formatScore } from './text';

interface NodeDetailsProps {
  node: Node;
  session: ScanSession;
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

function EdgeButtons({ edges, otherEnd, arrow, nameOf, onSelect }: { edges: Edge[]; otherEnd: 'from' | 'to'; arrow: string; nameOf: (id: string) => string; onSelect: (s: Selection) => void }) {
  if (edges.length === 0) return <p className="text-sm text-text-muted">None</p>;
  return (
    <ul className="grid gap-1">
      {edges.map((edge) => (
        <li key={edgeKey(edge)}>
          <button
            type="button"
            onClick={() => onSelect({ kind: 'edge', id: edgeKey(edge) })}
            data-testid="edge-button"
            className="min-h-11 w-full rounded-md border border-border px-3 py-1.5 text-left text-sm hover:border-accent"
          >
            <span className="text-text-muted">{edge.kind}</span> {arrow} {displayText(nameOf(edge[otherEnd]))}
            {edge.confidence === 'conditional' ? <span className="text-text-muted"> (conditional)</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function NodeDetails({ node, session, nameOf, onSelect }: NodeDetailsProps) {
  const incoming = session.result.graph.edges.filter((e) => e.to === node.id);
  const outgoing = session.result.graph.edges.filter((e) => e.from === node.id);
  const tags = Object.entries(node.tags).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const isEntry = session.entryPoints.has(node.id);
  const isJewel = session.crownJewels.has(node.id);

  return (
    <div data-testid="node-details">
      <h3 className="break-words text-lg font-semibold" data-testid="details-name">
        {displayText(node.name)}
      </h3>
      <p className="mb-2 flex flex-wrap gap-2 text-xs">
        {isEntry ? <span className="rounded border border-critical px-1.5 py-0.5">Entry point</span> : null}
        {isJewel ? <span className="rounded border border-crown-jewel px-1.5 py-0.5">Crown jewel</span> : null}
      </p>
      <dl className="divide-y divide-border">
        <Row label="ID">{node.id}</Row>
        <Row label="Type">
          <span data-testid="details-type">{node.type}</span>
        </Row>
        <Row label="Subtype">{displayText(node.subtype) || 'none'}</Row>
        <Row label="Sensitivity">{formatScore(node.sensitivity)}</Row>
        <Row label="Exposure">{formatScore(node.exposure)}</Row>
        <Row label="Source">
          {displayText(node.source.file)}, {displayLine(node.source.line)}
        </Row>
        <Row label="Tags">
          {tags.length === 0 ? (
            'none'
          ) : (
            <ul>
              {tags.map(([key, value]) => (
                <li key={key}>
                  <span className="text-text-muted">{displayText(key)}:</span> {displayText(value)}
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row label="Findings">
          {node.findings.length === 0 ? (
            'none'
          ) : (
            <ul className="list-disc pl-4">
              {node.findings.map((finding) => (
                <li key={finding}>{displayText(finding)}</li>
              ))}
            </ul>
          )}
        </Row>
      </dl>
      <h4 className="mb-1 mt-4 text-sm font-semibold">Incoming edges ({incoming.length})</h4>
      <EdgeButtons edges={incoming} otherEnd="from" arrow="from" nameOf={nameOf} onSelect={onSelect} />
      <h4 className="mb-1 mt-4 text-sm font-semibold">Outgoing edges ({outgoing.length})</h4>
      <EdgeButtons edges={outgoing} otherEnd="to" arrow="to" nameOf={nameOf} onSelect={onSelect} />
    </div>
  );
}
