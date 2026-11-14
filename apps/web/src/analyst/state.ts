import type { HouseId } from './houses';
import type { ScanSession, UiDiagnostic } from './load';

export type Selection = { kind: 'node' | 'edge'; id: string };
export type Tab = 'details' | 'paths' | 'blast';
/** Bottom sheets used on narrow screens. */
export type Sheet = 'nodes' | 'inspector' | null;

export interface State {
  session: ScanSession;
  /** The built-in house on screen, or null when the session came from an upload. */
  houseId: HouseId | null;
  selection: Selection | null;
  tab: Tab;
  drawerOpen: boolean;
  sheet: Sheet;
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
  | { type: 'set-drawer'; open: boolean }
  | { type: 'set-sheet'; sheet: Sheet }
  | { type: 'set-busy'; busy: boolean };

export function initialState(session: ScanSession, houseId: HouseId | null): State {
  return { session, houseId, selection: null, tab: 'details', drawerOpen: false, sheet: null, failure: null, busy: false };
}

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'load-ok':
      return { ...state, session: action.session, houseId: action.houseId, selection: null, tab: 'details', failure: null, sheet: null, busy: false };
    case 'load-failed':
      return { ...state, failure: { label: action.label, diagnostics: action.diagnostics }, drawerOpen: true, busy: false };
    case 'select':
      // Selecting while the Blast radius tab is open keeps it, so a click shows that node's blast radius at once.
      return { ...state, selection: action.selection, tab: state.tab === 'blast' ? 'blast' : 'details', sheet: 'inspector' };
    case 'clear-selection':
      return { ...state, selection: null, sheet: state.sheet === 'inspector' ? null : state.sheet };
    case 'set-tab':
      return { ...state, tab: action.tab };
    case 'set-drawer':
      return { ...state, drawerOpen: action.open };
    case 'set-sheet':
      return { ...state, sheet: action.sheet };
    case 'set-busy':
      return { ...state, busy: action.busy };
  }
}
