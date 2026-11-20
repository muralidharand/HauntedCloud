/** The nodes the maze shows (game-design.md, "Maze game values": Visible set). */
import { compareStrings, INTERNET_ID } from '@hauntedcloud/engine';
import { MAX_ROOMS } from './constants';
import type { MazeInput } from './types';

export interface VisibleSet {
  /** Shown node ids in selection order. */
  nodes: string[];
  /** Number of graph nodes (not `internet`) that are not shown. */
  hiddenCount: number;
}

export function chooseVisibleSet(input: MazeInput): VisibleSet {
  // A decoy is a prop in its holder's room, never a room: leaving it out keeps the layout the same with or without it.
  const known = new Set(input.graph.nodes.filter((n) => n.decoy !== true).map((n) => n.id).filter((id) => id !== INTERNET_ID));
  const chosen = new Set<string>();
  input.attackPaths.forEach((path, index) => {
    const inner = path.nodes.filter((n) => n !== INTERNET_ID && known.has(n));
    if (index === 0) {
      for (const n of inner) chosen.add(n);
      return;
    }
    const fresh = inner.filter((n) => !chosen.has(n));
    if (chosen.size + fresh.length <= MAX_ROOMS) for (const n of fresh) chosen.add(n);
  });
  if (chosen.size === 0) {
    for (const id of [...input.entryPoints].filter((n) => known.has(n)).sort(compareStrings)) {
      if (chosen.size < MAX_ROOMS) chosen.add(id);
    }
  }
  const candidates = new Set<string>();
  for (const e of input.graph.edges) {
    if (e.from === e.to) continue;
    const a = chosen.has(e.from);
    const b = chosen.has(e.to);
    if (a && !b && known.has(e.to)) candidates.add(e.to);
    if (b && !a && known.has(e.from)) candidates.add(e.from);
  }
  const order = [...candidates].sort((x, y) => {
    const hx = input.hops.get(x);
    const hy = input.hops.get(y);
    if (hx !== hy) return hx === undefined ? 1 : hy === undefined ? -1 : hx - hy;
    return compareStrings(x, y);
  });
  for (const id of order) {
    if (chosen.size >= MAX_ROOMS) break;
    chosen.add(id);
  }
  return { nodes: [...chosen], hiddenCount: known.size - chosen.size };
}
