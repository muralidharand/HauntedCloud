'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { buildMaze } from '../game/model/layout';
import { inputFromSession } from '../game/model/engine-input';
import type { RunAction } from '../game/model/types';
import { blastFor } from './blast';
import { Dialog } from './Dialog';
import { DiagnosticsDrawer } from './DiagnosticsDrawer';
import { GraphErrorBoundary } from './GraphErrorBoundary';
import { GraphView } from './GraphView';
import { DEFAULT_HOUSE, type HouseId } from './houses';
import { loadHouse, loadHouseSession } from './house-session';
import { Inspector } from './Inspector';
import { loadPlan, type ScanSession } from './load';
import { NodeList } from './NodeList';
import { readUpload } from './read-upload';
import { initialState, reducer, type Selection, type State } from './state';
import { SummaryStrip } from './SummaryStrip';
import { TopBar } from './TopBar';
import { useMediaQuery, WIDE_QUERY } from './use-media-query';

export interface InitialSession {
  session: ScanSession;
  houseId: HouseId | null;
}

/** Without an initial session (tests, embedding) the app starts on the default house in the plain analyst view. */
function init(initial: InitialSession | undefined): State {
  if (initial) return initialState(initial.session, initial.houseId, 'maze');
  return initialState(loadHouseSession(DEFAULT_HOUSE), DEFAULT_HOUSE, 'analyst');
}
/** Wait for a paint so the "Scanning..." status shows before the (synchronous) scan blocks the thread. */
const afterPaint = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const MazeView = dynamic(() => import('../game/ui/MazeView'), {
  ssr: false,
  loading: () => <p className="flex flex-1 items-center justify-center text-text-muted" role="status">Loading the maze</p>,
});

export function AnalystApp({ initial }: { initial?: InitialSession } = {}) {
  const [state, dispatch] = useReducer(reducer, initial, init);
  const [mazeFailed, setMazeFailed] = useState(false);
  const wide = useMediaQuery(WIDE_QUERY);
  const { session, selection } = state;

  // The engine's blast radius of the selected node, only while the Blast radius tab is open. One result
  // feeds both the panel and the graph highlight.
  const blast = useMemo(() => (state.tab === 'blast' ? blastFor(session, selection) : null), [state.tab, session, selection]);

  const removedEdgeIds = useMemo<ReadonlySet<string>>(() => new Set(state.fix?.removedEdgeIds ?? []), [state.fix?.removedEdgeIds]);
  const select = useCallback((s: Selection) => dispatch({ type: 'select', selection: s }), []);
  const clear = useCallback(() => dispatch({ type: 'clear-selection' }), []);

  // The maze is built from engine output only while it is on screen; the run lives in the reducer and survives the toggle.
  const maze = useMemo(() => (state.view === 'maze' ? buildMaze(inputFromSession(session)) : null), [state.view, session]);
  const onRun = useCallback(
    (action: RunAction) => {
      if (maze !== null) dispatch({ type: 'run', maze, action });
    },
    [maze],
  );
  const view = state.view;
  const toggleView = useCallback(() => dispatch({ type: 'set-view', view: view === 'maze' ? 'analyst' : 'maze' }), [view]);
  const onMazeFailed = useCallback(() => {
    setMazeFailed(true);
    dispatch({ type: 'set-view', view: 'analyst' });
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key.toLowerCase() !== 'l' || event.ctrlKey || event.metaKey || event.altKey) return;
      const el = event.target as HTMLElement | null;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      event.preventDefault();
      toggleView();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleView]);

  const onHouse = useCallback(async (id: HouseId) => {
    dispatch({ type: 'set-busy', busy: true });
    await afterPaint();
    const outcome = loadHouse(id);
    if (outcome.ok) dispatch({ type: 'load-ok', session: outcome.session, houseId: id });
    else dispatch({ type: 'load-failed', label: id, diagnostics: outcome.diagnostics });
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
      <TopBar houseId={state.houseId} label={session.label} busy={state.busy} onHouse={onHouse} onUpload={onUpload} view={view} onToggleView={toggleView} />
      {mazeFailed ? (
        <p role="alert" className="border-b border-border bg-surface px-4 py-2 text-sm text-critical" data-testid="maze-failed">
          The maze could not start in this browser. The plain analyst view shows the same cloud.
        </p>
      ) : null}
      <SummaryStrip session={session} onOpenDiagnostics={() => dispatch({ type: 'set-drawer', open: true })} />

      <main className="grid min-h-0 flex-1 grid-rows-[60dvh] xl:grid-cols-[16rem_minmax(0,1fr)_24rem] xl:grid-rows-1">
        {wide ? (
          <aside aria-label="Nodes" className="flex min-h-0 flex-col border-r border-border bg-surface p-3">
            {nodeList}
          </aside>
        ) : null}

        {view === 'maze' && maze !== null ? (
          <MazeView maze={maze} run={state.run} selection={selection} onRun={onRun} onSelect={select} onFailed={onMazeFailed} />
        ) : (
          <GraphErrorBoundary>
            <GraphView session={session} selection={selection} blast={blast} removedEdgeIds={removedEdgeIds} onSelect={select} onClear={clear} />
          </GraphErrorBoundary>
        )}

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
