'use client';

import { edgeKey } from '@hauntedcloud/engine';
import { useMemo, useRef, type KeyboardEvent } from 'react';
import { AttackPathsPanel } from './AttackPathsPanel';
import type { BlastResult } from './blast';
import { BlastRadiusPanel } from './BlastRadiusPanel';
import { EdgeDetails } from './EdgeDetails';
import type { FixState } from './fix';
import { FixTab } from './FixTab';
import type { ScanSession } from './load';
import { NodeDetails } from './NodeDetails';
import type { Action, Selection, Tab } from './state';

interface InspectorProps {
  session: ScanSession;
  selection: Selection | null;
  tab: Tab;
  /** Engine blast radius of the selected node (see blast.ts), or null. */
  blast: BlastResult | null;
  /** The fix being reviewed (see fix.ts), and the reducer's dispatch for the Fix tab. */
  fix: FixState | null;
  dispatch: (action: Action) => void;
  /** Edge ids the approved fix removes: the edge details say so in text. */
  removedEdgeIds: ReadonlySet<string>;
  onTab: (tab: Tab) => void;
  onSelect: (selection: Selection) => void;
  onClose: () => void;
}

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'details', label: 'Details' },
  { id: 'paths', label: 'Attack paths' },
  { id: 'blast', label: 'Blast radius' },
  { id: 'fix', label: 'Fix' },
];

export function Inspector({ session, selection, tab, blast, fix, dispatch, removedEdgeIds, onTab, onSelect, onClose }: InspectorProps) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const { nodes, edges } = useMemo(
    () => ({
      nodes: new Map(session.result.graph.nodes.map((n) => [n.id, n])),
      edges: new Map(session.result.graph.edges.map((e) => [edgeKey(e), e])),
    }),
    [session],
  );
  const nameOf = (id: string): string => nodes.get(id)?.name ?? id;

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (index + TABS.length - 1) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    else return;
    event.preventDefault();
    const target = TABS[next];
    if (target) {
      onTab(target.id);
      tabRefs.current[next]?.focus();
    }
  };

  const node = selection?.kind === 'node' ? nodes.get(selection.id) : undefined;
  const edge = selection?.kind === 'edge' ? edges.get(selection.id) : undefined;

  return (
    <div className="flex min-h-0 flex-col" data-testid="inspector">
      <div role="tablist" aria-label="Inspector" className="flex gap-1 border-b border-border">
        {TABS.map((t, index) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            id={`tab-${t.id}`}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => onTab(t.id)}
            onKeyDown={(e) => onKeyDown(e, index)}
            className={`min-h-11 px-3 text-sm ${tab === t.id ? 'border-b-2 border-accent text-text' : 'text-text-muted hover:text-text'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === 'details' ? (
          <>
            {selection ? (
              <div className="mb-3 flex justify-end">
                <button type="button" onClick={onClose} data-testid="clear-selection" className="min-h-11 rounded-md border border-border px-3 text-sm hover:border-accent">
                  Clear selection
                </button>
              </div>
            ) : null}
            {node ? (
              <NodeDetails node={node} session={session} nameOf={nameOf} onSelect={onSelect} />
            ) : edge && selection ? (
              <EdgeDetails
                edge={edge}
                detection={selection === null ? undefined : session.result.detection.edges.find((d) => d.key === selection.id)}
                alert={session.result.detection.paths.flatMap((p) => p.steps).find((s) => s.from === edge.from && s.to === edge.to)?.alert ?? null}
                nameOf={nameOf}
                onSelect={onSelect}
                choke={session.chokeByEdgeId.get(selection.id)}
                inFixSet={session.fixSetEdgeIds.has(selection.id)}
                fixStep={session.fixStepByEdgeId.get(selection.id)}
                removed={removedEdgeIds.has(selection.id)}
                onFix={(key) => dispatch({ type: 'fix-start', selection: { kind: 'choke', key } })}
              />
            ) : (
              <p className="text-sm text-text-muted" data-testid="details-hint">
                Select a node or an edge in the graph, or pick a node from the node list, to see its details.
              </p>
            )}
          </>
        ) : null}
        {tab === 'paths' ? (
          <AttackPathsPanel session={session} selection={selection} onSelect={onSelect} onMakeVisible={(key) => dispatch({ type: 'fix-start', selection: { kind: 'visibility', key } })} />
        ) : null}
        {tab === 'blast' ? <BlastRadiusPanel session={session} selection={selection} result={blast} onSelect={onSelect} /> : null}
        {tab === 'fix' ? <FixTab session={session} fix={fix} dispatch={dispatch} /> : null}
      </div>
    </div>
  );
}
