/** Score: the player's weight against par, the weight of the engine's top listed attack path. */
import { RATING_GOOD_FACTOR, type Rating } from './constants';
import type { Maze, Run } from './types';

/** Sum of the stored weights of the primary edges of the steps taken, the first step (internet to the entry point) included. */
export const playerWeight = (run: Run): number => run.moves.reduce((sum, m) => sum + m.step.weight, 0);

export interface Score {
  weight: number;
  par: number | null;
  difference: number | null;
  rating: Rating | null;
}

export function ratingFor(weight: number, par: number): Rating {
  if (weight <= par) return 'perfect';
  if (weight <= par * RATING_GOOD_FACTOR) return 'good';
  return 'wandering';
}

export function scoreOf(maze: Maze, run: Run): Score {
  const weight = playerWeight(run);
  if (maze.par === null) return { weight, par: null, difference: null, rating: null };
  return { weight, par: maze.par, difference: weight - maze.par, rating: ratingFor(weight, maze.par) };
}
