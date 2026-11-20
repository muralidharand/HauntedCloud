// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useReducer } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { proposeDecoys } from '@hauntedcloud/engine';
import { FixTab } from './FixTab';
import { HOUSES } from './houses';
import { loadPlan, type ScanSession } from './load';
import { residualDecoys } from './fix';
import { DecoyPanel } from './DecoyPanel';
import { initialState, reducer, type State } from './state';
import { alarmAtText, seenAtText } from './wording';

afterEach(cleanup);

function session(id: string): ScanSession {
  const house = HOUSES.find((h) => h.id === id)!;
  const outcome = loadPlan(house.id, house.plan, { requiredAccess: house.requiredAccess, sourceFiles: [{ name: `${house.id}/main.tf`, text: house.tf }] });
  if (!outcome.ok) throw new Error('fixture failed to load');
  return outcome.session;
}

function Harness({ s, onState }: { s: ScanSession; onState?: (state: State) => void }) {
  const [state, dispatch] = useReducer(reducer, undefined, () => initialState(s, null));
  onState?.(state);
  return <FixTab session={s} fix={state.fix} dispatch={dispatch} />;
}
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));

describe('Decoys in the Fix tab (possessed lab)', () => {
  const lab = session('possessed-lab');
  const step = proposeDecoys(lab.remediation!, 'x|y')[0]; // a step on no listed path: the engine says no holder
  it('the engine rejects a step on no path (so the panel has a rejected state to show)', () => {
    expect(step?.status).toBe('rejected');
    expect(step?.reason).toBe('no-holder');
  });

  it('lists the residual steps of Fix all under "Decoys", outside the fix-all button', () => {
    render(<Harness s={lab} />);
    const group = screen.getByTestId('decoys-group');
    expect(group.textContent).toContain('never part of');
    expect(within(group).getAllByTestId('decoy-step').length).toBeGreaterThan(0);
  });

  it('ready: shows the holder, the engine numbers before and after for each path, "Alarm wired" and the Terraform', () => {
    render(<Harness s={lab} />);
    click('decoy-open');
    const panel = screen.getByTestId('decoy-panel');
    const suggestion = residualDecoys(lab)[0]!;
    expect(panel.getAttribute('data-status')).toBe(suggestion.status);
    expect(screen.getByTestId('decoy-holder').textContent).toContain('task');
    const rows = screen.getAllByTestId('decoy-path');
    expect(rows.length).toBe(suggestion.paths.length);
    suggestion.paths.forEach((p, i) => {
      const total = lab.result.attackPaths.find((a) => a.nodes.join('>') === p.key)!.steps.length;
      const row = within(rows[i]!);
      expect(row.getByTestId('decoy-seen-before').textContent).toContain(seenAtText(p.before.firstLoggedStep, total));
      expect(row.getByTestId('decoy-seen-after').textContent).toContain(seenAtText(p.after.firstLoggedStep, total));
      expect(row.getByTestId('decoy-alarm-before').textContent).toContain(alarmAtText(p.before.firstAlertedStep, total));
      expect(row.getByTestId('decoy-alarm-after').textContent).toContain(alarmAtText(p.after.firstAlertedStep, total));
    });
    expect(screen.getByTestId('decoy-wired').textContent).toContain('Alarm wired');
    expect(screen.getByTestId('decoy-wired').textContent).toContain('Nobody is subscribed yet');
    expect(screen.getByTestId('patch-viewer').textContent).toContain('aws_secretsmanager_secret');
  });

  it('Check then Approve work as for fixes and the approved row lists the decoy', () => {
    let state: State | undefined;
    render(<Harness s={lab} onState={(next) => (state = next)} />);
    click('decoy-open');
    expect((screen.getByTestId('fix-approve') as HTMLButtonElement).disabled).toBe(true);
    click('fix-check');
    expect(screen.getByTestId('decoy-check').textContent).toContain('Real edges changed: 0');
    click('fix-approve');
    expect(state?.fix?.approval?.approved).toBe(true);
    expect(screen.getByTestId('decoy-approved-row').textContent).toContain('recorded at step 4');
    expect(screen.getByTestId('decoy-approved-row').textContent).toContain('alarm at step 4');
    expect(state?.fix?.removedEdgeIds).toEqual([]);
  });

  it('Fix all never contains a decoy', () => {
    render(<Harness s={lab} />);
    click('fix-all');
    expect(screen.queryByTestId('decoy-panel')).toBeNull();
    for (const p of screen.getAllByTestId('proposal')) expect(p.getAttribute('data-generator')).not.toMatch(/^decoy/);
  });
});

describe('Decoys: other states', () => {
  it('needs-parameters: asks for the values and shows no numbers yet', () => {
    const lab = session('possessed-lab');
    const ready = residualDecoys(lab)[0]!;
    render(<DecoyPanel suggestion={{ ...ready, status: 'needs-parameters', paths: [], alertWired: null }} session={lab} onValue={() => undefined} />);
    expect(screen.getByTestId('decoy-no-paths').textContent).toContain('Fill in the values');
    expect(screen.queryByTestId('decoy-wired')).toBeNull();
  });

  it('a rejected suggestion shows its reason and no actions', () => {
    // Manor has no residual steps after Fix all: open a decoy on a step the engine rejects through a hand-made selection.
    const lab = session('possessed-lab');
    function Open() {
      const [state, dispatch] = useReducer(reducer, undefined, () => reducer(initialState(lab, null), { type: 'fix-start', selection: { kind: 'decoy', key: 'x|y', decoyKind: 'decoy-secret' } }));
      return <FixTab session={lab} fix={state.fix} dispatch={dispatch} />;
    }
    render(<Open />);
    expect(screen.getByTestId('decoy-rejected').getAttribute('data-reason')).toBe('no-holder');
    expect(screen.queryByTestId('fix-check')).toBeNull();
    expect(screen.queryByTestId('fix-approve')).toBeNull();
    expect(screen.queryByTestId('patch-viewer')).toBeNull();
  });
});
