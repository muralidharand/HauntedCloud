/** Exits of the current room and keyboard direction picking. A route leaves a room through the side of its port. */
import { PASSABLE } from './run';
import { centreOf } from './grid';
import type { Corridor, Maze, Room, Run, Side } from './types';

export type Direction = 'up' | 'down' | 'left' | 'right';
const SIDE_OF: Record<Direction, Side> = { up: 'N', down: 'S', left: 'W', right: 'E' };

export interface Exit {
  corridor: Corridor;
  side: Side;
  /** Route length in cells (a tunnel counts as its straight length). */
  length: number;
  passable: boolean;
}

function sideAndLength(maze: Maze, corridor: Corridor): { side: Side; length: number } {
  const [a, b] = corridor.from < corridor.to ? [corridor.from, corridor.to] : [corridor.to, corridor.from];
  const link = maze.links.find((l) => l.a === a && l.b === b);
  const forward = corridor.from === a;
  if (link !== undefined && !link.route.tunnel) return { side: forward ? link.route.sideA : link.route.sideB, length: link.route.cells.length };
  const from = centreOf((maze.rooms.get(corridor.from) as Room).rect);
  const to = centreOf((maze.rooms.get(corridor.to) as Room).rect);
  const dx = to.c - from.c;
  const dy = to.r - from.r;
  const length = Math.abs(dx) + Math.abs(dy);
  if (Math.abs(dy) >= Math.abs(dx)) return { side: dy < 0 ? 'N' : 'S', length };
  return { side: dx < 0 ? 'W' : 'E', length };
}

/** Corridors leaving the current room to unvisited rooms (sealed ones included, marked not passable), sorted by target id. */
export function exitsOf(maze: Maze, run: Run): Exit[] {
  const current = run.path[run.path.length - 1];
  if (current === undefined) return [];
  const exits: Exit[] = [];
  for (const c of maze.corridors.values()) {
    if (c.from !== current || run.path.includes(c.to)) continue;
    const { side, length } = sideAndLength(maze, c);
    exits.push({ corridor: c, side, length, passable: PASSABLE.has(c.state) && maze.rooms.get(c.to)?.state !== 'sealed' });
  }
  return exits.sort((x, y) => (x.corridor.to < y.corridor.to ? -1 : x.corridor.to > y.corridor.to ? 1 : 0));
}

/** The passable exit through the side of `direction`: shortest route first, then smallest room id. Null when there is none. */
export function pickExit(maze: Maze, run: Run, direction: Direction): Exit | null {
  const candidates = exitsOf(maze, run).filter((e) => e.passable && e.side === SIDE_OF[direction]);
  candidates.sort((x, y) => x.length - y.length || (x.corridor.to < y.corridor.to ? -1 : 1));
  return candidates[0] ?? null;
}
