import { stepKey, type ChokeStep } from '@hauntedcloud/engine';
import type { Maze } from '../model/types';

/**
 * The fix "Now seal it" opens: among the choke point steps the maze carries on its corridors (engine ChokeSteps) that close the top attack path, the cheapest (lowest
 * `fixCost`), then the one that closes the most paths, then `from>to>kind` in code-unit order. Reads engine data only and
 * computes no security result. Null when the top path is closed by no single step (or after a fix).
 */
export function sealTarget(maze: Pick<Maze, 'topPath' | 'corridors' | 'phase'>): ChokeStep | null {
  const top = maze.topPath;
  if (top === null || maze.phase === 'after-fix') return null;
  const seen = new Set<string>();
  const candidates: ChokeStep[] = [];
  for (const c of maze.corridors.values()) {
    if (c.choke === null || !c.choke.closesPaths.includes(top.id) || seen.has(stepKey(c.choke))) continue;
    seen.add(stepKey(c.choke));
    candidates.push(c.choke);
  }
  if (candidates.length === 0) return null;
  const key = (e: ChokeStep): string => stepKey(e);
  return [...candidates].sort((a, b) => a.fixCost - b.fixCost || b.closes - a.closes || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))[0] ?? null;
}
