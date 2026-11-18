// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useReducer } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ReasonSchema, SourceIdSchema, type EdgeDetection } from '@hauntedcloud/engine';
import { AttackPathsPanel } from './AttackPathsPanel';
import { EdgeDetails } from './EdgeDetails';
import { FixTab } from './FixTab';
import { HOUSES } from './houses';
import { loadPlan, type ScanSession } from './load';
import { initialState, reducer } from './state';
import { LABEL_TEXT, REASON_TEXT, SOURCE_TEXT, firstSeenText, loggedBadge, stealthText, stepStateText } from './wording';

afterEach(cleanup);

function session(id: string): ScanSession {
  const house = HOUSES.find((h) => h.id === id)!;
  const outcome = loadPlan(house.id, house.plan, { requiredAccess: house.requiredAccess, sourceFiles: [{ name: `${house.id}/main.tf`, text: house.tf }] });
  if (!outcome.ok) throw new Error('fixture failed to load');
  return outcome.session;
}

describe('wording (text for every engine id and state)', () => {
  it('has a text for every log source and every reason code of the engine', () => {
    for (const id of SourceIdSchema.options) expect(SOURCE_TEXT[id], id).toBeTruthy();
    for (const id of ReasonSchema.options) expect(REASON_TEXT[id], id).toBeTruthy();
    expect(Object.keys(LABEL_TEXT).sort()).toEqual(['partly visible', 'silent end to end', 'visibility unknown']);
  });
  it('says Logged, Not logged and Unknown with three different shapes', () => {
    const badges = [true, false, null].map(loggedBadge);
    expect(badges.map((b) => b.text)).toEqual(['Logged', 'Not logged', 'Unknown']);
    expect(new Set(badges.map((b) => b.icon)).size).toBe(3);
  });
  it('writes stealth, first seen and a step state in words', () => {
    expect(stealthText(0.67)).toBe('Stealth 67%');
    const steps = new Array(5).fill(null) as never;
    expect(firstSeenText({ firstLoggedStep: 5, unknownSteps: 3, steps })).toBe('First seen at step 5 of 5');
    expect(firstSeenText({ firstLoggedStep: null, unknownSteps: 0, steps })).toBe('Never seen in the logs');
    expect(firstSeenText({ firstLoggedStep: null, unknownSteps: 1, steps })).toBe('Not seen in the logs we can confirm');
    expect(stepStateText(true, ['cloudtrail-mgmt'], 'covered')).toBe('Logged: CloudTrail management events');
    expect(stepStateText(false, [], 'no-source')).toContain('Not logged: no log in the plan records it');
    expect(stepStateText(null, [], 'unverified-mapping')).toContain('Unknown: AWS documentation does not say');
  });
});

describe('attack paths panel', () => {
  it('Asylum: stealth, label and first seen at step 5 of 5, with the state of each step as text', () => {
    const s = session('asylum');
    render(<AttackPathsPanel session={s} selection={null} />);
    const first = screen.getAllByTestId('attack-path')[0]!;
    expect(within(first).getByTestId('path-stealth').textContent).toBe('Stealth 20%');
    expect(within(first).getByTestId('path-label').textContent).toBe('Partly visible');
    expect(within(first).getByTestId('path-first-seen').textContent).toBe('First seen at step 5 of 5');
    const states = within(first).getAllByTestId('path-step').map((el) => el.getAttribute('data-logged'));
    expect(states).toEqual(['false', 'unknown', 'unknown', 'unknown', 'true']);
    expect(within(first).getAllByTestId('logged-badge').map((b) => b.textContent)).toEqual([
      expect.stringContaining('Not logged'),
      expect.stringContaining('Unknown'),
      expect.stringContaining('Unknown'),
      expect.stringContaining('Unknown'),
      expect.stringContaining('Logged'),
    ]);
    expect(screen.getAllByTestId('attack-path')[1]!.querySelector('[data-testid="path-first-seen"]')?.textContent).toBe('First seen at step 5 of 6');
  });
  it('Manor: visibility unknown, and the engine value is not recomputed (the text is the engine result)', () => {
    const s = session('manor');
    render(<AttackPathsPanel session={s} selection={null} />);
    const path = screen.getByTestId('attack-path');
    const d = s.result.detection.paths[0]!;
    expect(within(path).getByTestId('path-stealth').textContent).toBe(stealthText(d.stealth));
    expect(within(path).getByTestId('path-label').textContent).toBe('Visibility unknown');
    expect(within(path).getByTestId('path-first-seen').textContent).toBe('Not seen in the logs we can confirm');
    expect(within(path).getAllByTestId('path-step').map((el) => el.getAttribute('data-logged'))).toEqual(['false', 'unknown', 'false']);
  });
});

describe('edge details badge', () => {
  it('shows Logged with the sources, Not logged with the reason, and a separate alert badge', () => {
    const s = session('asylum');
    const nameOf = (id: string): string => id;
    const edge = s.result.graph.edges.find((e) => e.kind === 'read' && e.to.startsWith('secret:'))!;
    const detection = s.result.detection.edges.find((d) => d.key === `${edge.from}|${edge.kind}|${edge.to}`)!;
    const { unmount } = render(<EdgeDetails edge={edge} detection={detection} nameOf={nameOf} onSelect={() => undefined} />);
    expect(screen.getByTestId('logged-badge').textContent).toContain('Logged');
    expect(screen.getByTestId('logged-detail').textContent).toBe('CloudTrail management events');
    expect(screen.queryByTestId('alert-badge')).toBeNull();
    unmount();
    const alerted: EdgeDetection = { ...detection, alerts: ['PrivilegeEscalation:IAMUser/AnomalousBehavior'] };
    render(<EdgeDetails edge={edge} detection={alerted} nameOf={nameOf} onSelect={() => undefined} />);
    expect(screen.getByTestId('alert-badge').textContent).toContain('May be alerted');
    expect(screen.getByTestId('logged-badge').textContent).toContain('Logged');
  });
});

function Harness({ s }: { s: ScanSession }) {
  const [state, dispatch] = useReducer(reducer, undefined, () => initialState(s, null));
  return <FixTab session={s} fix={state.fix} dispatch={dispatch} />;
}

describe('Fix tab: make steps visible', () => {
  it('lists the silent steps apart from "Fix all"; the Manor S3 fix is checked, shows the stealth drop and is approved', () => {
    const s = session('manor');
    render(<Harness s={s} />);
    const group = screen.getByTestId('make-visible-group');
    expect(within(group).getAllByTestId('make-visible-step').length).toBe(2);
    expect(group.textContent).toContain('never part of "Fix all"');
    const buttons = within(group).getAllByTestId('make-visible');
    fireEvent.click(buttons[buttons.length - 1]!);
    expect(screen.getByTestId('fix-title').textContent).toContain('Make visible');
    expect(screen.getByTestId('visibility-choices').textContent).toContain('Recommended');
    expect(screen.getByTestId('proposal-summary').textContent).toContain('does not alert anyone and does not stop it');
    expect(screen.getByTestId('patch-viewer').getAttribute('data-mode')).toBe('diff');
    expect(screen.getByTestId('patch-viewer').textContent).toContain('event_selector');
    expect((screen.getByTestId('fix-approve') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('fix-check'));
    const stealth = screen.getByTestId('fix-stealth').textContent ?? '';
    expect(stealth).toContain('Stealth 67% before, Stealth 33% after');
    expect(screen.queryByTestId('fix-closes-nothing')).toBeNull();
    fireEvent.click(screen.getByTestId('fix-approve'));
    expect(screen.getByTestId('fix-approved')).toBeTruthy();
    expect(within(screen.getByTestId('before-after')).getByTestId('ba-silent').textContent).toContain('2 before, 1 after');
  });

  it('"Fix all" never includes a visibility proposal', () => {
    const s = session('manor');
    render(<Harness s={s} />);
    fireEvent.click(screen.getByTestId('fix-all'));
    for (const el of screen.getAllByTestId('proposal')) expect(el.getAttribute('data-generator')).not.toMatch(/^trail-|^flow-log|^apigw-stage/);
  });
});
