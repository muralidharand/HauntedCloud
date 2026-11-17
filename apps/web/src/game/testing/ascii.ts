/** ASCII view of a maze tile map for human review (test support, not shipped). */
import { KIND_CODE } from '../model/tilemap';
import type { Maze } from '../model/types';

/**
 * Legend: `#` wall, `.` corridor, `=` bridge, `D` doorway, letters = room floor (the same letter for every cell of
 * a room; `*` marks the centre row's middle cell), blank = empty. Tunnels are listed below the map.
 */
export function asciiOf(maze: Maze): string {
  const letters = new Map<string, string>();
  [...maze.rooms.keys()].forEach((id, i) => letters.set(id, String.fromCharCode(65 + (i % 26))));
  const grid: string[][] = Array.from({ length: maze.height }, () => Array.from({ length: maze.width }, () => ' '));
  for (let r = 0; r < maze.height; r++) {
    for (let c = 0; c < maze.width; c++) {
      const k = maze.tiles.kinds[r * maze.width + c];
      grid[r]![c] = k === KIND_CODE.wall ? '#' : k === KIND_CODE.corridor ? '.' : k === KIND_CODE.bridge ? '=' : k === KIND_CODE.doorway ? '+' : k === KIND_CODE['room-floor'] ? '?' : ' ';
    }
  }
  for (const room of maze.rooms.values()) {
    const { c, r, w, h } = room.rect;
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) grid[y]![x] = letters.get(room.id) as string;
    grid[r + Math.floor(h / 2)]![c + Math.floor(w / 2)] = room.isCrownJewel ? '$' : room.isEntryPoint ? '>' : '*';
  }
  const lines = grid.map((row) => row.join('').replace(/\s+$/, ''));
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const legend = [...maze.rooms.values()].map((r) => `${letters.get(r.id)} = ${r.id} (ring ${r.ring}${r.isEntryPoint ? ', entry' : ''}${r.isCrownJewel ? ', jewel' : ''}${r.state === 'sealed' ? ', sealed' : ''})`);
  const tunnels = maze.links.filter((l) => l.route.tunnel).map((l) => `tunnel ${l.a} - ${l.b}`);
  return [`${maze.width} x ${maze.height} tiles, ${maze.rooms.size} rooms, ${maze.links.length} links, ${maze.tunnels} tunnels`, ...lines, '', ...legend, ...tunnels].join('\n');
}
