'use client';

import { useId, useMemo, useState } from 'react';
import type { ScanSession } from './load';
import type { Selection } from './state';
import { displayText } from './text';
import { NODE_TYPES } from './tokens';

interface NodeListProps {
  session: ScanSession;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
}

/** Every node as a button list: the keyboard and screen-reader path to the graph. */
export function NodeList({ session, selection, onSelect }: NodeListProps) {
  const searchId = useId();
  const typeId = useId();
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');

  const rows = useMemo(() => {
    const maxRing = Math.max(0, ...session.hops.values());
    const ringOf = (id: string): number => session.hops.get(id) ?? maxRing + 1;
    const q = query.trim().toLowerCase();
    return session.result.graph.nodes
      .filter((n) => (type === '' || n.type === type) && (q === '' || n.name.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)))
      .map((n) => ({ node: n, ring: ringOf(n.id), reachable: session.hops.has(n.id) }))
      .sort((a, b) => a.ring - b.ring || (a.node.name < b.node.name ? -1 : a.node.name > b.node.name ? 1 : 0) || (a.node.id < b.node.id ? -1 : 1));
  }, [session, query, type]);

  return (
    <section aria-label="Node list" className="flex min-h-0 flex-col gap-2" data-testid="node-list">
      <div className="grid gap-2">
        <div className="grid gap-1">
          <label htmlFor={searchId} className="text-sm text-text-muted">
            Search nodes
          </label>
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="min-h-11 rounded-md border border-border bg-surface px-3 text-sm text-text"
          />
        </div>
        <div className="grid gap-1">
          <label htmlFor={typeId} className="text-sm text-text-muted">
            Type
          </label>
          <select id={typeId} value={type} onChange={(e) => setType(e.target.value)} className="min-h-11 rounded-md border border-border bg-surface px-3 text-sm text-text">
            <option value="">All types</option>
            {NODE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="text-sm text-text-muted" aria-live="polite">
        {rows.length} of {session.result.graph.nodes.length} nodes
      </p>
      <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto overflow-x-hidden rounded-md border border-border">
        {rows.map(({ node, ring, reachable }) => {
          const selected = selection?.kind === 'node' && selection.id === node.id;
          return (
            <li key={node.id}>
              <button
                type="button"
                onClick={() => onSelect({ kind: 'node', id: node.id })}
                aria-current={selected ? 'true' : undefined}
                data-testid="node-row"
                data-node-id={node.id}
                className={`flex min-h-11 w-full min-w-0 flex-col items-start gap-0.5 break-words px-3 py-2 text-left text-sm hover:bg-surface-raised ${selected ? 'bg-surface-raised outline outline-2 -outline-offset-2 outline-accent' : ''}`}
              >
                <span className="font-medium">{displayText(node.name)}</span>
                <span className="text-text-muted">
                  {node.type}
                  {node.subtype ? ` / ${displayText(node.subtype)}` : ''} - {reachable ? `ring ${ring}` : 'not reachable'}
                </span>
                {session.entryPoints.has(node.id) || session.crownJewels.has(node.id) ? (
                  <span className="flex gap-2 text-xs">
                    {session.entryPoints.has(node.id) ? <span className="rounded border border-critical px-1.5 py-0.5">entry point</span> : null}
                    {session.crownJewels.has(node.id) ? <span className="rounded border border-crown-jewel px-1.5 py-0.5">crown jewel</span> : null}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
