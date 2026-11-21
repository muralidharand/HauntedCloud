import type { Maze, Run } from '../model/types';
import { GOAL_LINES } from './copy';

/** The one-line goal for the HUD, from Model state (text only; it never decides anything). */
export function goalText(maze: Pick<Maze, 'phase'>, run: Pick<Run, 'status'>): string {
  if (maze.phase === 'after-fix') return GOAL_LINES.sealed;
  if (run.status === 'choosing') return GOAL_LINES.choosing;
  if (run.status === 'won') return GOAL_LINES.won;
  return GOAL_LINES.playing;
}

export function GoalLine({ maze, run }: { maze: Pick<Maze, 'phase'>; run: Pick<Run, 'status'> }) {
  return (
    <p className="text-sm font-semibold text-accent-hover" data-testid="goal-line">
      {goalText(maze, run)}
    </p>
  );
}
