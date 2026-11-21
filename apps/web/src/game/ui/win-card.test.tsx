// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stepKey } from '@hauntedcloud/engine';
import { houseInput } from '../testing/helpers';
import { keysFor } from '../model/keys';
import { buildMaze } from '../model/layout';
import { newRun, step } from '../model/run';
import { scoreOf } from '../model/score';
import type { Maze, Run } from '../model/types';
import { Hud } from './Hud';
import { goalText } from './GoalLine';
import { sealTarget } from './seal';

afterEach(cleanup);
const won = (maze: Maze): Run => {
  const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet');
  let run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
  for (const n of nodes.slice(1)) run = step(maze, run, { type: 'move', room: n });
  return run;
};
const hud = (maze: Maze, run: Run, onSeal?: (key: string) => void) =>
  render(<Hud maze={maze} run={run} keys={keysFor(maze, run)} score={scoreOf(maze, run)} fixNumbers={null} fixProblem={null} onRun={() => undefined} onSeal={onSeal} />);

describe('goal line and win card', () => {
  const asylum = buildMaze(houseInput('asylum'));
  it('the goal line follows the run: choose a door, reach the data, seal it', () => {
    expect(goalText(asylum, newRun())).toBe('Choose a haunted door: something open to the internet.');
    expect(goalText(asylum, { ...newRun(), status: 'playing' })).toBe('Reach a golden pumpkin.');
    expect(goalText(asylum, { ...newRun(), status: 'won' })).toBe('You reached the data. Now switch sides and seal the route.');
    expect(goalText({ phase: 'after-fix' }, newRun())).toBe('Route sealed.');
    hud(asylum, newRun());
    expect(screen.getByTestId('goal-line').textContent).toBe('Choose a haunted door: something open to the internet.');
  });
  it('a win shows "You reached the data." and a "Now seal it" button that opens the chosen choke point', () => {
    const onSeal = vi.fn();
    hud(asylum, won(asylum), onSeal);
    expect(screen.getByTestId('win-panel').textContent).toContain('You reached the data.');
    expect(screen.getByTestId('win-panel').textContent).toMatch(/in \d+ rooms?\./);
    const button = screen.getByTestId('seal-it');
    expect(button.textContent).toBe('Now seal it');
    fireEvent.click(button);
    const target = sealTarget(asylum);
    expect(target).not.toBeNull();
    expect(onSeal).toHaveBeenCalledWith(stepKey(target!));
  });
  it('without a closing step the button is not shown and the card says so', () => {
    const noChoke: Maze = { ...asylum, corridors: new Map([...asylum.corridors].map(([k, c]) => [k, { ...c, choke: null }])) };
    hud(noChoke, won(asylum));
    expect(screen.queryByTestId('seal-it')).toBeNull();
    expect(screen.getByTestId('no-single-fix').textContent).toBe('No single fix closes this route; open the Fix tab to see the options.');
  });
});
