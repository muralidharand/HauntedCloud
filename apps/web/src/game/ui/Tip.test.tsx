// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { houseInput } from '../testing/helpers';
import { keysFor } from '../model/keys';
import { buildMaze } from '../model/layout';
import { newRun, step } from '../model/run';
import { scoreOf } from '../model/score';
import type { Maze, Run } from '../model/types';
import { TIPS } from './copy';
import { Hud } from './Hud';
import { Tip } from './Tip';

afterEach(cleanup);

describe('Tip', () => {
  it('shows the meaning and the cloud line on hover, hides on leave, and always gives screen readers the text', () => {
    render(
      <Tip id="menace">
        <p data-testid="anchor">Menace level 80</p>
      </Tip>,
    );
    const anchor = screen.getByTestId('anchor');
    const describedBy = anchor.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy as string)?.textContent).toContain('Risk score (0 to 100) of the top route.');
    expect(document.getElementById(describedBy as string)?.textContent).toContain('In the cloud:');
    expect(screen.queryByTestId('tip-bubble')).toBeNull();
    fireEvent.pointerEnter(anchor, { pointerType: 'mouse' });
    expect(screen.getByTestId('tip-bubble').textContent).toContain('Risk score (0 to 100) of the top route.');
    expect(screen.getByTestId('tip-bubble').textContent).toContain('How likely and damaging the best attack route is.');
    fireEvent.pointerLeave(anchor.parentElement as HTMLElement, { pointerType: 'mouse' });
    expect(screen.queryByTestId('tip-bubble')).toBeNull();
  });
  it('opens on keyboard focus and closes on Escape and on blur', () => {
    render(
      <Tip id="restart">
        <button type="button" data-testid="b">Restart</button>
      </Tip>,
    );
    const b = screen.getByTestId('b');
    act(() => b.focus());
    expect(screen.getByTestId('tip-bubble').textContent).toContain('Start the run again from the doors.');
    expect(screen.getByTestId('tip-bubble').textContent).not.toContain('In the cloud');
    fireEvent.keyDown(b, { key: 'Escape' });
    expect(screen.queryByTestId('tip-bubble')).toBeNull();
    act(() => b.focus());
    fireEvent.blur(b);
    expect(screen.queryByTestId('tip-bubble')).toBeNull();
  });
  it('keeps the element\'s own aria-describedby and adds its own', () => {
    render(
      <Tip id="ghost">
        <button type="button" aria-describedby="ghost-reason" data-testid="g">Watch</button>
      </Tip>,
    );
    expect((screen.getByTestId('g').getAttribute('aria-describedby') ?? '').split(' ')[0]).toBe('ghost-reason');
    expect((screen.getByTestId('g').getAttribute('aria-describedby') ?? '').split(' ').length).toBe(2);
  });
  it('a tap on touch toggles it', () => {
    render(
      <Tip id="stealth">
        <span data-testid="s">Stealth 10%</span>
      </Tip>,
    );
    const s = screen.getByTestId('s');
    // jsdom has no PointerEvent: give the events the pointer type a phone sends.
    for (const make of [createEvent.pointerEnter, createEvent.pointerOver]) {
      const event = make(s);
      Object.defineProperty(event, 'pointerType', { value: 'touch' });
      fireEvent(s, event);
    }
    expect(screen.queryByTestId('tip-bubble')).toBeNull();
    fireEvent.click(s);
    expect(screen.getByTestId('tip-bubble')).toBeTruthy();
    fireEvent.click(s);
    expect(screen.queryByTestId('tip-bubble')).toBeNull();
  });
  it('an unknown id renders the child as it is', () => {
    render(
      <Tip id="nope">
        <span data-testid="x">x</span>
      </Tip>,
    );
    expect(screen.getByTestId('x').getAttribute('aria-describedby')).toBeNull();
  });
});

describe('every HUD item has a tip', () => {
  const asylum = buildMaze(houseInput('asylum'));
  const nodes = asylum.topPath!.nodes.filter((n) => n !== 'internet');
  const won = (): Run => nodes.slice(1).reduce((run, n) => step(asylum, run, { type: 'move', room: n }), step(asylum, newRun(), { type: 'choose-entry', room: nodes[0] as string }));
  const hud = (maze: Maze, run: Run) =>
    render(<Hud maze={{ ...maze, hiddenRooms: 2, hiddenBridges: 1 }} run={run} keys={keysFor(maze, run)} score={scoreOf(maze, run)} fixNumbers={null} fixProblem={null} onRun={() => undefined} onHelp={() => undefined} onSeal={() => undefined} />);
  const inTip = (testId: string): boolean => [...document.querySelectorAll(`[data-testid="${testId}"]`)].every((el) => el.closest('[data-tip]') !== null);
  it('score, keys, menace, route visibility, hidden counts and every button', () => {
    hud(asylum, won());
    for (const id of ['hud-score', 'key-ring', 'restart', 'undo', 'ghost', 'blast-toggle', 'how-to-play']) expect(inTip(id), id).toBe(true);
    const first = screen.getByTestId('hud-first-seen');
    expect([...first.querySelectorAll('[data-tip]')].map((e) => e.getAttribute('data-tip'))).toEqual(expect.arrayContaining(['first-seen', 'stealth']));
    expect([...screen.getByTestId('hud-hidden').querySelectorAll('[data-tip]')].map((e) => e.getAttribute('data-tip'))).toEqual(['rooms-not-shown', 'bridge']);
    expect(screen.getByText(/Menace level/, { selector: 'p' }).closest('[data-tip]')?.getAttribute('data-tip')).toBe('menace');
  });
  it('replay controls have tips', () => {
    hud(asylum, { ...won(), replay: { index: 0 } });
    expect(inTip('ghost-next')).toBe(true);
    expect(inTip('ghost-stop')).toBe(true);
  });
  it('every tip used by the HUD exists in the copy table', () => {
    hud(asylum, won());
    const ids = new Set(TIPS.map((t) => t.id));
    for (const el of document.querySelectorAll('[data-tip]')) expect(ids.has(el.getAttribute('data-tip') as string), el.getAttribute('data-tip') as string).toBe(true);
  });
});
