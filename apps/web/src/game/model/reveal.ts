/**
 * Fog of war: only the entry points, the rooms already visited, the current room and the rooms one corridor away
 * from it are revealed. A sealed corridor still reveals its target (the player sees where it leads).
 */
import type { Maze, Run } from './types';

export function revealed(maze: Maze, run: Run): Set<string> {
  const out = new Set<string>(maze.entryPoints);
  for (const id of run.path) out.add(id);
  const current = run.path[run.path.length - 1];
  if (current !== undefined) for (const c of maze.corridors.values()) if (c.from === current) out.add(c.to);
  return out;
}
