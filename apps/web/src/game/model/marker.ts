/**
 * Alpha of the player marker (detection coverage, game-design.md): translucent while the step that brought it to its
 * room, or the replay step on screen, is not logged. The logged state is the engine's step value; nothing is computed
 * here and the alpha never changes score, par, reveal or fog.
 */
import { UNLOGGED_MARKER_ALPHA } from './constants';
import type { Maze, Run } from './types';

export function markerAlpha(maze: Maze, run: Run): number {
  if (run.replay !== null && run.replay.index > 0 && maze.topPath !== null) {
    return maze.topPath.steps[run.replay.index - 1]?.logged === false ? UNLOGGED_MARKER_ALPHA : 1;
  }
  const last = run.moves[run.moves.length - 1];
  return last?.step.logged === false ? UNLOGGED_MARKER_ALPHA : 1;
}
