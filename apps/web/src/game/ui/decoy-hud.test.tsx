// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { THEME } from '../theme';
import { decoyState } from '../model/decoys';
import { buildMaze } from '../model/layout';
import { newRun } from '../model/run';
import type { Decoy, Maze } from '../model/types';
import { keysFor } from '../model/keys';
import { scoreOf } from '../model/score';
import { loadHouseSession } from '../../analyst/house-session';
import { inputFromSession } from '../model/engine-input';
import { Hud } from './Hud';

afterEach(cleanup);

const lab = buildMaze(inputFromSession(loadHouseSession('possessed-lab')));
const holder = lab.topPath!.nodes[2]!;
const decoy: Decoy = { id: 'secret:x', name: 'decoy', kind: 'decoy-secret', room: holder, detectedAtStep: 4, firstAlertedStep: 4 };
const show = (d: Decoy, replayIndex: number | null) => {
  const maze: Maze = { ...lab, decoys: [d] };
  const run = { ...newRun(), replay: replayIndex === null ? null : { index: replayIndex } };
  render(<Hud maze={maze} run={run} keys={keysFor(maze, run)} score={scoreOf(maze, run)} fixNumbers={null} fixProblem={null} onRun={() => undefined} />);
  return { maze, run };
};

describe('the decoy line of the HUD', () => {
  it('says Waiting before the replay reaches the holder room', () => {
    show(decoy, null);
    const line = screen.getByTestId('hud-decoy');
    expect(line.getAttribute('data-state')).toBe('waiting');
    expect(line.textContent).toContain('Waiting');
  });

  it('says the engine step numbers once the replay has reached it', () => {
    const { maze, run } = show(decoy, 2);
    expect(decoyState(maze, run, decoy)).toBe('lit');
    const line = screen.getByTestId('hud-decoy');
    expect(line.getAttribute('data-state')).toBe('lit');
    expect(line.textContent).toContain('Attacker detected at step 4');
    expect(line.textContent).toContain('Alarm at step 4');
    expect(line.textContent).toContain(THEME.decoy.name);
  });

  it('says no log can see it for a blind decoy', () => {
    show({ ...decoy, detectedAtStep: null, firstAlertedStep: null }, 2);
    expect(screen.getByTestId('hud-decoy').getAttribute('data-state')).toBe('blind');
    expect(screen.getByTestId('hud-decoy').textContent).toContain(`No log can see this ${THEME.decoy.label}`);
  });

  it('shows nothing without decoys', () => {
    const maze = lab;
    render(<Hud maze={maze} run={newRun()} keys={keysFor(maze, newRun())} score={scoreOf(maze, newRun())} fixNumbers={null} fixProblem={null} onRun={() => undefined} />);
    expect(screen.queryByTestId('hud-decoys')).toBeNull();
  });
});
