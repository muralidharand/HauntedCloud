import { describe, expect, it } from 'vitest';
import { HOUSES } from './houses';
import { loadPlan, type ScanSession } from './load';
import { initialState, reducer } from './state';

function session(id: string): ScanSession {
  const house = HOUSES.find((h) => h.id === id)!;
  const outcome = loadPlan(house.id, house.plan);
  if (!outcome.ok) throw new Error('fixture failed to load');
  return outcome.session;
}

describe('reducer', () => {
  const manor = session('manor');
  const asylum = session('asylum');

  it('starts with nothing selected and the drawer closed', () => {
    const s = initialState(manor, 'manor');
    expect(s.selection).toBeNull();
    expect(s.drawerOpen).toBe(false);
    expect(s.failure).toBeNull();
  });

  it('select switches to the details tab and opens the inspector sheet', () => {
    const s = reducer({ ...initialState(manor, 'manor'), tab: 'paths' }, { type: 'select', selection: { kind: 'node', id: 'internet' } });
    expect(s.selection).toEqual({ kind: 'node', id: 'internet' });
    expect(s.tab).toBe('details');
    expect(s.sheet).toBe('inspector');
  });

  it('select keeps the Blast radius tab, so a click shows that node\'s blast radius at once', () => {
    const open = { ...initialState(manor, 'manor'), tab: 'blast' as const };
    const s = reducer(open, { type: 'select', selection: { kind: 'node', id: 'internet' } });
    expect(s.tab).toBe('blast');
    expect(s.selection).toEqual({ kind: 'node', id: 'internet' });
    expect(s.sheet).toBe('inspector');
    // selecting from the Attack paths tab or the Details tab still lands on Details
    expect(reducer({ ...open, tab: 'details' }, { type: 'select', selection: { kind: 'edge', id: 'x' } }).tab).toBe('details');
  });

  it('clear-selection clears the selection and closes the inspector sheet only', () => {
    const selected = reducer(initialState(manor, 'manor'), { type: 'select', selection: { kind: 'node', id: 'internet' } });
    expect(reducer(selected, { type: 'clear-selection' })).toMatchObject({ selection: null, sheet: null });
    expect(reducer({ ...selected, sheet: 'nodes' }, { type: 'clear-selection' }).sheet).toBe('nodes');
  });

  it('load-ok replaces the session, clears selection, failure and sheet', () => {
    const before = {
      ...reducer(initialState(manor, 'manor'), { type: 'select', selection: { kind: 'node', id: 'internet' } }),
      failure: { label: 'x', diagnostics: [] },
      busy: true,
    };
    const s = reducer(before, { type: 'load-ok', session: asylum, houseId: 'asylum' });
    expect(s).toMatchObject({ houseId: 'asylum', selection: null, failure: null, sheet: null, busy: false });
    expect(s.session).toBe(asylum);
  });

  it('load-failed keeps the session, stores the failure and opens the drawer', () => {
    const diagnostics = [{ severity: 'error' as const, origin: 'upload' as const, message: 'bad' }];
    const s = reducer({ ...initialState(manor, 'manor'), busy: true }, { type: 'load-failed', label: 'bad.json', diagnostics });
    expect(s.session).toBe(manor);
    expect(s.failure).toEqual({ label: 'bad.json', diagnostics });
    expect(s.drawerOpen).toBe(true);
    expect(s.busy).toBe(false);
  });

  it('set-tab, set-drawer, set-sheet and set-busy change only their field', () => {
    const base = initialState(manor, 'manor');
    expect(reducer(base, { type: 'set-tab', tab: 'paths' }).tab).toBe('paths');
    expect(reducer(base, { type: 'set-drawer', open: true }).drawerOpen).toBe(true);
    expect(reducer(base, { type: 'set-sheet', sheet: 'nodes' }).sheet).toBe('nodes');
    expect(reducer(base, { type: 'set-busy', busy: true }).busy).toBe(true);
  });
});
