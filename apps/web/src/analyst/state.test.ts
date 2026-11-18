import { describe, expect, it } from 'vitest';
import { HOUSES } from './houses';
import { loadPlan, type ScanSession } from './load';
import { buildMaze } from '../game/model/layout';
import { inputFromSession } from '../game/model/engine-input';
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

describe('reducer: the fix being reviewed', () => {
  const manor = session('manor');
  const started = reducer(initialState(manor, 'manor'), { type: 'fix-start', selection: { kind: 'fixSet' } });
  // The content of a check is not looked at by the reducer: it only stores what the engine returned.
  const check = { planDigest: 'd' } as never;

  it('fix-start opens the Fix tab with an empty fix', () => {
    expect(started.tab).toBe('fix');
    expect(started.fix).toEqual({ selection: { kind: 'fixSet' }, values: {}, alt: 0, validation: null, approval: null, removedEdgeIds: [] });
  });

  it('fix-check stores the check; fix-approve stores the approval and the removed edges', () => {
    const checked = reducer(started, { type: 'fix-check', validation: check });
    expect(checked.fix?.validation).toBe(check);
    const approved = reducer(checked, { type: 'fix-approve', approval: { approved: true, overridden: false, overriddenFlags: [] }, removedEdgeIds: ['a|read|b'] });
    expect(approved.fix?.removedEdgeIds).toEqual(['a|read|b']);
    const refused = reducer(checked, { type: 'fix-approve', approval: { approved: false, reason: 'stale-validation', flags: [] }, removedEdgeIds: ['a|read|b'] });
    expect(refused.fix?.removedEdgeIds).toEqual([]);
  });

  it('fix-set-value stores the typed value, drops the approval and the marks, and keeps the check for the tab to compare', () => {
    const approved = reducer(reducer(started, { type: 'fix-check', validation: check }), {
      type: 'fix-approve',
      approval: { approved: true, overridden: false, overriddenFlags: [] },
      removedEdgeIds: ['a|read|b'],
    });
    const edited = reducer(approved, { type: 'fix-set-value', proposalId: 'p1', name: 'resources', value: ['x'] });
    expect(edited.fix?.values).toEqual({ p1: { resources: ['x'] } });
    expect(edited.fix?.approval).toBeNull();
    expect(edited.fix?.removedEdgeIds).toEqual([]);
    expect(edited.fix?.validation).toBe(check);
    const second = reducer(edited, { type: 'fix-set-value', proposalId: 'p1', name: 'other', value: 'y' });
    expect(second.fix?.values).toEqual({ p1: { resources: ['x'], other: 'y' } });
  });

  it('fix-reset clears the fix, and loading another plan clears it too', () => {
    expect(reducer(started, { type: 'fix-reset' }).fix).toBeNull();
    expect(reducer(started, { type: 'load-ok', session: manor, houseId: 'manor' }).fix).toBeNull();
  });

  it('fix actions without a fix change nothing', () => {
    const idle = initialState(manor, 'manor');
    expect(reducer(idle, { type: 'fix-check', validation: check })).toBe(idle);
    expect(reducer(idle, { type: 'fix-set-value', proposalId: 'p', name: 'n', value: 'v' })).toBe(idle);
  });
});

describe('view and run state', () => {
  const manor = session('manor');
  const asylum = session('asylum');
  it('starts in the requested view with a fresh run', () => {
    expect(initialState(manor, 'manor').view).toBe('analyst');
    expect(initialState(manor, 'manor', 'maze').view).toBe('maze');
    expect(initialState(manor, 'manor', 'maze').run.status).toBe('choosing');
  });
  it('toggling the view keeps the session, selection, tab and run', () => {
    const maze = buildMaze(inputFromSession(manor));
    let s = initialState(manor, 'manor', 'maze');
    s = reducer(s, { type: 'select', selection: { kind: 'node', id: maze.entryPoints[0] as string } });
    s = reducer(s, { type: 'set-tab', tab: 'blast' });
    s = reducer(s, { type: 'run', maze, action: { type: 'choose-entry', room: maze.entryPoints[0] as string } });
    const before = s;
    const lit = reducer(s, { type: 'set-view', view: 'analyst' });
    const back = reducer(lit, { type: 'set-view', view: 'maze' });
    expect(lit.view).toBe('analyst');
    expect({ ...lit, view: 'maze' }).toEqual(before);
    expect(back).toEqual(before);
    expect(back.run.path).toEqual([maze.entryPoints[0]]);
  });
  it('a failed load keeps the run; a new load clears it', () => {
    const maze = buildMaze(inputFromSession(manor));
    let s = initialState(manor, 'manor', 'maze');
    s = reducer(s, { type: 'run', maze, action: { type: 'choose-entry', room: maze.entryPoints[0] as string } });
    const failed = reducer(s, { type: 'load-failed', label: 'x.json', diagnostics: [] });
    expect(failed.run).toEqual(s.run);
    expect(failed.view).toBe('maze');
    const loaded = reducer(s, { type: 'load-ok', session: asylum, houseId: 'asylum' });
    expect(loaded.run.status).toBe('choosing');
    expect(loaded.selection).toBeNull();
  });
});