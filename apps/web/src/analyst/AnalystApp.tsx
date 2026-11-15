'use client';

import { useCallback, useMemo, useReducer } from 'react';
import { blastFor } from './blast';
import { Dialog } from './Dialog';
import { DiagnosticsDrawer } from './DiagnosticsDrawer';
import { GraphErrorBoundary } from './GraphErrorBoundary';
import { GraphView } from './GraphView';
import { DEFAULT_HOUSE, findHouse, type House, type HouseId } from './houses';
import { Inspector } from './Inspector';
import { loadPlan, type ScanSession } from './load';
import { NodeList } from './NodeList';
import { readUpload } from './read-upload';
import { initialState, reducer, type Selection, type State } from './state';
import { SummaryStrip } from './SummaryStrip';
import { TopBar } from './TopBar';
import { useMediaQuery, WIDE_QUERY } from './use-media-query';

/** The scan options of a built-in house: its required access and its main.tf (fixes are diffs against it). */
const houseOptions = (house: House) => ({ requiredAccess: house.requiredAccess, sourceFiles: [{ name: `${house.id}/main.tf`, text: house.tf }] });

/** Load a built-in house. The bundled plans always load; a failure here is a bug, shown as a diagnostic. */
function loadHouseSession(id: HouseId): ScanSession {
  const house = findHouse(id);
  const outcome = house ? loadPlan(house.id, house.plan, houseOptions(house)) : null;
  if (!outcome?.ok) {
    throw new Error(`built-in house "${id}" failed to load`);
  }
  return outcome.session;
}

function init(): State {
  return initialState(loadHouseSession(DEFAULT_HOUSE), DEFAULT_HOUSE);
}

/** Wait for a paint so the "Scanning..." status shows before the (synchronous) scan blocks the thread. */
const afterPaint = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export function AnalystApp() {
  const [state, dispatch] = useReducer(reducer, undefined, init);
  const wide = useMediaQuery(WIDE_QUERY);
  const { session, selection } = state;

  // The engine's blast radius of the selected node, only while the Blast radius tab is open. One result
  // feeds both the panel and the graph highlight.
  const blast = useMemo(() => (state.tab === 'blast' ? blastFor(session, selection) : null), [state.tab, session, selection]);

  const removedEdgeIds = useMemo<ReadonlySet<string>>(() => new Set(state.fix?.removedEdgeIds ?? []), [state.fix?.removedEdgeIds]);
  const select = useCallback((s: Selection) => dispatch({ type: 'select', selection: s }), []);
  const clear = useCallback(() => dispatch({ type: 'clear-selection' }), []);

  const onHouse = useCallback(async (id: HouseId) => {
    dispatch({ type: 'set-busy', busy: true });
    await afterPaint();
    const house = findHouse(id);
    const outcome = house ? loadPlan(house.id, house.plan, houseOptions(house)) : null;
    if (outcome?.ok) dispatch({ type: 'load-ok', session: outcome.session, houseId: id });
    else dispatch({ type: 'load-failed', label: id, diagnostics: outcome && !outcome.ok ? outcome.diagnostics : [] });
  }, []);

  const onUpload = useCallback(async (file: File) => {
    dispatch({ type: 'set-busy', busy: true });
    const read = await readUpload(file);
    if (!read.ok) {
      dispatch({ type: 'load-failed', label: file.name, diagnostics: read.diagnostics });
      return;
    }
    await afterPaint();
    const outcome = loadPlan(file.name, read.text);
    if (outcome.ok) dispatch({ type: 'load-ok', session: outcome.session, houseId: null });
    else dispatch({ type: 'load-failed', label: file.name, diagnostics: outcome.diagnostics });
  }, []);

  const nodeList = <NodeList session={session} selection={selection} onSelect={select} />;
  const inspector = (
    <Inspector
      session={session}
      selection={selection}
      tab={state.tab}
      blast={blast}
      fix={state.fix}
      dispatch={dispatch}
      removedEdgeIds={removedEdgeIds}
      onTab={(tab) => dispatch({ type: 'set-tab', tab })}
      onSelect={select}
      onClose={clear}
    />
  );

  return (
    <div className="flex min-h-dvh flex-col bg-background text-text xl:h-dvh">
      <TopBar houseId={state.houseId} label={session.label} busy={state.busy} onHouse={onHouse} onUpload={onUpload} />
      <SummaryStrip session={session} onOpenDiagnostics={() => dispatch({ type: 'set-drawer', open: true })} />

      <main className="grid min-h-0 flex-1 grid-rows-[60dvh] xl:grid-cols-[16rem_minmax(0,1fr)_24rem] xl:grid-rows-1">
        {wide ? (
          <aside aria-label="Nodes" className="flex min-h-0 flex-col border-r border-border bg-surface p-3">
            {nodeList}
          </aside>
        ) : null}

        <GraphErrorBoundary>
          <GraphView session={session} selection={selection} blast={blast} removedEdgeIds={removedEdgeIds} onSelect={select} onClear={clear} />
        </GraphErrorBoundary>

        {wide ? (
          <aside aria-label="Inspector" className="flex min-h-0 flex-col border-l border-border bg-surface">
            {inspector}
          </aside>
        ) : null}
      </main>

      {!wide ? (
        <nav aria-label="Panels" className="flex gap-2 border-t border-border bg-surface p-3">
          <button
            type="button"
            onClick={() => dispatch({ type: 'set-sheet', sheet: 'nodes' })}
            data-testid="open-nodes"
            className="min-h-11 flex-1 rounded-md border border-border bg-surface-raised px-3 text-sm hover:border-accent"
          >
            Nodes
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'set-sheet', sheet: 'inspector' })}
            data-testid="open-inspector"
            className="min-h-11 flex-1 rounded-md border border-border bg-surface-raised px-3 text-sm hover:border-accent"
          >
            Inspector
          </button>
        </nav>
      ) : null}

      {!wide ? (
        <>
          <Dialog open={state.sheet === 'nodes'} onClose={() => dispatch({ type: 'set-sheet', sheet: null })} title="Nodes" variant="sheet" testId="nodes-sheet">
            {nodeList}
          </Dialog>
          <Dialog
            open={state.sheet === 'inspector'}
            onClose={() => dispatch({ type: 'clear-selection' })}
            title="Inspector"
            variant="sheet"
            testId="inspector-sheet"
          >
            {inspector}
          </Dialog>
        </>
      ) : null}

      <DiagnosticsDrawer
        open={state.drawerOpen}
        onClose={() => dispatch({ type: 'set-drawer', open: false })}
        session={session}
        failure={state.failure}
      />
    </div>
  );
}
