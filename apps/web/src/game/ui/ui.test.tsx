// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { edge, graphOf, houseInput, inputFromGraph, node } from '../testing/helpers';
import { keysFor } from '../model/keys';
import { buildMaze } from '../model/layout';
import { newRun, step } from '../model/run';
import { scoreOf } from '../model/score';
import type { Maze, Run, RunAction } from '../model/types';
import { Hud } from './Hud';
import { Minimap } from './Minimap';
import { BridgePanel, ExitList, KeyRing, MoveLog, RoomList } from './Panels';

afterEach(cleanup);

const asylum = buildMaze(houseInput('asylum'));
const top = asylum.topPath!.nodes.filter((n) => n !== 'internet');
function play(maze: Maze, count = Infinity): Run {
  const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet');
  let run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
  for (const n of nodes.slice(1, count)) run = step(maze, run, { type: 'move', room: n });
  return run;
}
const hud = (maze: Maze, run: Run, onRun: (a: RunAction) => void = () => undefined, extra: { fixNumbers?: Parameters<typeof Hud>[0]['fixNumbers']; fixProblem?: string | null } = {}) =>
  render(<Hud maze={maze} run={run} keys={keysFor(maze, run)} score={scoreOf(maze, run)} fixNumbers={extra.fixNumbers ?? null} fixProblem={extra.fixProblem ?? null} onRun={onRun} />);

describe('HUD', () => {
  it('asks for an entry point before the run starts, and shows par', () => {
    hud(asylum, newRun());
    expect(screen.getByTestId('hud-position').textContent).toMatch(/Choose an entry point/);
    expect(screen.getByTestId('hud-score').textContent).toContain(`par ${asylum.par}`);
    expect((screen.getByTestId('undo') as HTMLButtonElement).disabled).toBe(true);
  });
  it('a won run shows the win panel with the weight, par and rating', () => {
    hud(asylum, play(asylum));
    expect(screen.getByTestId('win-panel').textContent).toMatch(/weight is 10/);
    expect(screen.getByTestId('win-panel').textContent).toContain('perfect');
    expect(screen.getByTestId('key-ring').textContent).toContain('Cursed key');
  });
  it('says what is not shown, and the engine risk score is information only', () => {
    hud(asylum, newRun());
    expect(screen.getByTestId('hud-hidden').textContent).toMatch(/rooms are shown|rooms not shown/);
    expect(screen.getAllByText(/Menace level/).length).toBeGreaterThan(0);
  });
  it('buttons send the matching actions', () => {
    const onRun = vi.fn();
    hud(asylum, play(asylum, 2), onRun);
    fireEvent.click(screen.getByTestId('restart'));
    fireEvent.click(screen.getByTestId('undo'));
    fireEvent.click(screen.getByTestId('ghost'));
    fireEvent.click(screen.getByTestId('blast-toggle'));
    expect(onRun.mock.calls.map((c) => (c[0] as RunAction).type)).toEqual(['restart', 'undo', 'replay-start', 'toggle-blast']);
  });
  it('with no route, the ghost button is disabled and says why; after a fix the numbers show', () => {
    const empty = buildMaze(inputFromGraph(graphOf([node('entry:e', 'entry')], [edge('internet', 'entry:e')])));
    hud(empty, newRun());
    expect((screen.getByTestId('ghost') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('no-route').textContent).toMatch(/No route/);
    cleanup();
    const after = { ...asylum, phase: 'after-fix' as const, noRoute: true, topPath: null, par: null };
    hud(after, newRun(), undefined, { fixNumbers: { jewelsBefore: 2, jewelsAfter: 0, pathsBefore: 2, pathsAfter: 0, topRiskBefore: 40, topRiskAfter: 0 } });
    expect(screen.getByTestId('no-route').textContent).toMatch(/No winnable route remains/);
    expect(screen.getByTestId('fix-numbers').textContent).toContain('2 to 0');
  });
  it('announces the last notice in a live region', () => {
    const run = step(asylum, newRun(), { type: 'move', room: top[1] as string });
    hud(asylum, run);
    const live = screen.getByTestId('notice');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toMatch(/entry point first/);
  });
  it('shows the replay controls while a replay runs', () => {
    const run = step(asylum, newRun(), { type: 'replay-start' });
    hud(asylum, run);
    expect(screen.getByTestId('ghost-next')).toBeTruthy();
    expect(screen.getByTestId('ghost-stop')).toBeTruthy();
  });
});

describe('panels', () => {
  it('the room list never names an unrevealed room', () => {
    const run = newRun();
    render(<RoomList maze={asylum} run={run} onSelect={() => undefined} />);
    const table = screen.getByTestId('room-list');
    const entry = [...asylum.rooms.values()].find((r) => r.isEntryPoint)!;
    const hidden = [...asylum.rooms.values()].filter((r) => !r.isEntryPoint);
    expect(table.textContent).toContain(entry.name);
    expect(within(table).getAllByText('Unrevealed room').length).toBe(hidden.length);
    for (const r of hidden) expect(table.textContent).not.toContain(r.id);
  });
  it('exits list the real technique and kinds; entry points are buttons before the run', () => {
    const onRun = vi.fn();
    const { rerender } = render(<ExitList maze={asylum} run={newRun()} onRun={onRun} />);
    fireEvent.click(screen.getByTestId(`enter-${top[0]}`));
    expect(onRun).toHaveBeenCalledWith({ type: 'choose-entry', room: top[0] });
    rerender(<ExitList maze={asylum} run={play(asylum, 2)} onRun={onRun} />);
    const exit = screen.getByTestId(`exit-${top[2]}`);
    const c = asylum.corridors.get(`${top[1]}>${top[2]}`)!;
    expect(exit.textContent).toContain(c.technique);
    expect(exit.textContent).toContain(c.kinds.join(' + '));
  });
  it('the move log shows the engine evidence of every step', () => {
    const run = play(asylum);
    render(<MoveLog maze={asylum} moves={run.moves} />);
    const log = screen.getByTestId('move-log');
    for (const s of asylum.topPath!.steps) expect(log.textContent).toContain(s.evidence.statement);
  });
  it('the bridge panel shows the engine label and starts the fix with the step key', () => {
    const corridor = [...asylum.corridors.values()].find((c) => c.choke !== null)!;
    const onFix = vi.fn();
    render(<BridgePanel corridor={corridor} onFix={onFix} />);
    expect(screen.getByTestId('bridge-panel').textContent).toContain(corridor.choke!.label);
    fireEvent.click(screen.getByTestId('bridge-fix'));
    expect(onFix).toHaveBeenCalledWith(`${corridor.choke!.from}>${corridor.choke!.to}>${corridor.choke!.kind}`);
  });
  it('the key ring is plain text', () => {
    render(<KeyRing keys={keysFor(asylum, play(asylum))} />);
    expect(screen.getByTestId('key-ring').textContent).toMatch(/Skeleton key x\d.*Cursed key/);
  });
});

describe('minimap', () => {
  it('is a small decorative canvas that names the player room and stays within its box', () => {
    const lab = buildMaze(houseInput('possessed-lab'));
    const run = play(asylum, 2);
    const { rerender } = render(<Minimap maze={lab} run={newRun()} />);
    const canvas = screen.getByTestId('minimap') as HTMLCanvasElement;
    expect(canvas.getAttribute('aria-hidden')).toBe('true');
    expect(canvas.getAttribute('data-player')).toBe('');
    expect(canvas.width).toBeLessThanOrEqual(168);
    expect(canvas.height).toBeLessThanOrEqual(128);
    rerender(<Minimap maze={asylum} run={run} />);
    expect((screen.getByTestId('minimap') as HTMLCanvasElement).getAttribute('data-player')).toBe(run.path[run.path.length - 1]);
  });
});

describe('plan-derived text is only ever text', () => {
  const hostile = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const g = graphOf(
    [{ ...node('entry:e', 'entry'), name: hostile }, { ...node('data:d', 'data', 0.9), name: 'bucket <b>bold</b>' }],
    [{ ...edge('internet', 'entry:e'), evidence: { file: 'main.tf', line: 0, statement: '<svg onload=alert(3)> statement' } }, { ...edge('entry:e', 'data:d', 'read'), evidence: { file: 'main.tf', line: 7, statement: '"<iframe>"' } }],
  );
  const maze = buildMaze(inputFromGraph(g));
  it('names, evidence and file names appear as text, never as elements', () => {
    const run = step(maze, newRun(), { type: 'choose-entry', room: 'entry:e' });
    const { container } = render(
      <div>
        <RoomList maze={maze} run={run} onSelect={() => undefined} />
        <MoveLog maze={maze} moves={step(maze, run, { type: 'move', room: 'data:d' }).moves} />
        <ExitList maze={maze} run={run} onRun={() => undefined} />
      </div>,
    );
    expect(container.querySelector('img, script, svg, iframe, b')).toBeNull();
    expect(container.textContent).toContain(hostile);
    expect(container.textContent).toContain('line unknown');
  });
  it('a redacted value is never shown', () => {
    const r = { ...maze, rooms: maze.rooms };
    const secret = { redacted: true } as unknown as string;
    const run = step(r, newRun(), { type: 'choose-entry', room: 'entry:e' });
    const moves = run.moves.map((m) => ({ ...m, step: { ...m.step, evidence: { ...m.step.evidence, statement: secret } } }));
    const { container } = render(<MoveLog maze={r} moves={moves} />);
    expect(container.textContent).toContain('[redacted]');
    expect(container.textContent).not.toContain('[object Object]');
  });
});
