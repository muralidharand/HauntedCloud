/**
 * The blast radius view from one room: the engine's `blastRadius` grouped ring by ring.
 * Rooms that are not revealed are only counted; their names and positions are never returned.
 */
import { blastRadius, type BlastRadius } from '@hauntedcloud/engine';
import { revealed } from './reveal';
import type { Maze, MazeInput, Room, Run } from './types';

export interface BlastView {
  /** The engine result, untouched. */
  result: BlastRadius;
  /** Revealed rooms in the maze, by hop number (1, 2, 3...). */
  rings: ReadonlyMap<number, Room[]>;
  /** Reached nodes that are in the maze but not revealed yet (counted, not named). */
  unrevealed: number;
  /** Reached nodes outside the maze's visible set. */
  notShown: number;
}

export function blastView(input: MazeInput, maze: Maze, run: Run, room: string): BlastView {
  const result = blastRadius(input.graph, room);
  const seen = revealed(maze, run);
  const rings = new Map<number, Room[]>();
  let unrevealed = 0;
  let notShown = 0;
  for (const n of result.nodes) {
    const r = maze.rooms.get(n.node);
    if (r === undefined) notShown += 1;
    else if (!seen.has(n.node)) unrevealed += 1;
    else rings.set(n.hops, [...(rings.get(n.hops) ?? []), r]);
  }
  return { result, rings, unrevealed, notShown };
}
