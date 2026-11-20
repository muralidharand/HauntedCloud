import type { Approval, ParameterValue, Validation } from '@hauntedcloud/engine';
import { newRun, step } from '../game/model/run';
import type { Maze, Run, RunAction } from '../game/model/types';
import { startFix, type FixSelection, type FixState } from './fix';
import type { HouseId } from './houses';
import type { ScanSession, UiDiagnostic } from './load';

export type Selection = { kind: 'node' | 'edge'; id: string };
export type Tab = 'details' | 'paths' | 'blast' | 'fix';
/** The maze (game) or the plain analyst view ("lights on"). Both read the same state. */
export type View = 'maze' | 'analyst';
/** Bottom sheets used on narrow screens. */
export type Sheet = 'nodes' | 'inspector' | null;

export interface State {
  session: ScanSession;
  /** The built-in house on screen, or null when the session came from an upload. */
  houseId: HouseId | null;
  selection: Selection | null;
  tab: Tab;
  /** The fix being reviewed (selection, typed values, check result, approval), or null. Cleared when another plan loads. */
  fix: FixState | null;
  drawerOpen: boolean;
  sheet: Sheet;
  /** Which view is on screen. Switching keeps everything else, the run included. */
  view: View;
  /** The player's run in the maze. Lives here so it survives switching views. */
  run: Run;
  /** The last failed load; the previous session stays on screen. */
  failure: { label: string; diagnostics: UiDiagnostic[] } | null;
  busy: boolean;
}

export type Action =
  | { type: 'load-ok'; session: ScanSession; houseId: HouseId | null }
  | { type: 'load-failed'; label: string; diagnostics: UiDiagnostic[] }
  | { type: 'select'; selection: Selection }
  | { type: 'clear-selection' }
  | { type: 'set-tab'; tab: Tab }
  | { type: 'fix-start'; selection: FixSelection }
  | { type: 'fix-set-value'; proposalId: string; name: string; value: ParameterValue }
  | { type: 'fix-choose'; alt: number }
  | { type: 'fix-check'; validation: Validation }
  | { type: 'fix-approve'; approval: Approval; removedEdgeIds: readonly string[] }
  | { type: 'fix-reset' }
  | { type: 'set-view'; view: View }
  | { type: 'run'; maze: Maze; action: RunAction }
  | { type: 'set-drawer'; open: boolean }
  | { type: 'set-sheet'; sheet: Sheet }
  | { type: 'set-busy'; busy: boolean };

export function initialState(session: ScanSession, houseId: HouseId | null, view: View = 'analyst'): State {
  return { session, houseId, selection: null, tab: 'details', fix: null, drawerOpen: false, sheet: null, view, run: newRun(), failure: null, busy: false };
}

function baseReducer(state: State, action: Action): State {
  switch (action.type) {
    case 'load-ok':
      return { ...state, session: action.session, houseId: action.houseId, selection: null, tab: 'details', fix: null, run: newRun(), failure: null, sheet: null, busy: false };
    case 'load-failed':
      return { ...state, failure: { label: action.label, diagnostics: action.diagnostics }, drawerOpen: true, busy: false };
    case 'select':
      // Selecting while the Blast radius tab is open keeps it, so a click shows that node's blast radius at once.
      return { ...state, selection: action.selection, tab: state.tab === 'blast' ? 'blast' : 'details', sheet: 'inspector' };
    case 'clear-selection':
      return { ...state, selection: null, sheet: state.sheet === 'inspector' ? null : state.sheet };
    case 'set-tab':
      return { ...state, tab: action.tab };
    case 'fix-start':
      return { ...state, fix: startFix(action.selection), tab: 'fix', sheet: 'inspector' };
    case 'fix-set-value': {
      if (state.fix === null) return state;
      // An edit drops the approval and the marks on the graph. The earlier check is kept: it is current only while the plan
      // digest it ran on equals the digest of the edited plan, so the tab can say "out of date" and a value changed back is current again.
      const values = { ...state.fix.values, [action.proposalId]: { ...state.fix.values[action.proposalId], [action.name]: action.value } };
      return { ...state, fix: { ...state.fix, values, approval: null, removedEdgeIds: [] } };
    }
    case 'fix-choose':
      return state.fix === null ? state : { ...state, fix: { ...state.fix, alt: action.alt, validation: null, approval: null, removedEdgeIds: [] } };
    case 'fix-check':
      return state.fix === null ? state : { ...state, fix: { ...state.fix, validation: action.validation, approval: null, removedEdgeIds: [] } };
    case 'fix-approve':
      return state.fix === null ? state : { ...state, fix: { ...state.fix, approval: action.approval, removedEdgeIds: action.approval.approved ? action.removedEdgeIds : [] } };
    case 'fix-reset':
      return { ...state, fix: null };
    case 'set-view':
      return { ...state, view: action.view };
    case 'run':
      return { ...state, run: step(action.maze, state.run, action.action) };
    case 'set-drawer':
      return { ...state, drawerOpen: action.open };
    case 'set-sheet':
      return { ...state, sheet: action.sheet };
    case 'set-busy':
      return { ...state, busy: action.busy };
  }
}

const MAZE_CHANGED = 'The maze changed after the fix. Choose an entry point again.';
const MAZE_RESTORED = 'The maze is back to the original. Choose an entry point again.';

/** The reducer. When an approved fix appears or goes away, the maze changes, so the run starts over (its corridors may no longer exist). */
export function reducer(state: State, action: Action): State {
  const next = baseReducer(state, action);
  // An approved decoy adds a prop to the maze and changes no room or corridor, so it never restarts the run.
  const was = state.fix?.approval?.approved === true && state.fix.selection.kind !== 'decoy';
  const is = next.fix?.approval?.approved === true && next.fix.selection.kind !== 'decoy';
  if (was === is || action.type === 'load-ok') return next;
  return { ...next, run: { ...newRun(), notice: is ? MAZE_CHANGED : MAZE_RESTORED } };
}