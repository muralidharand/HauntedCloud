/**
 * Motion events: what changed between two Model states, as plain data for the renderer and the HUD to animate. A pure
 * function of the two states and the last action. It reads Model state and never writes it, and nothing here decides anything:
 * an effect that is skipped, finished early or never played leaves the screen showing exactly what the Model says.
 */
import { decoyState } from '../model/decoys';
import { keysFor } from '../model/keys';
import { revealed } from '../model/reveal';
import type { Maze, Run, RunAction } from '../model/types';

export interface MotionState {
  maze: Maze;
  run: Run;
}

export type MotionEvent =
  /** The player picked a door (no walk: the marker appears there). */
  | { type: 'entered'; room: string }
  /** The marker walks from one room to another (forward, or back after Back). */
  | { type: 'moved'; from: string; to: string; back: boolean }
  /** A move was refused (no way out, a sealed or warded corridor). `ward` is the warded corridor's from/to when that is the reason. */
  | { type: 'blocked'; room: string | null; ward: { from: string; to: string } | null }
  /** Rooms that became visible (fog of war). */
  | { type: 'revealed'; rooms: string[] }
  | { type: 'keyGranted'; kind: 'skeleton' | 'cursed'; room: string }
  | { type: 'won'; room: string }
  /** The re-scanned maze of an approved fix: the corridors that are now warded. */
  | { type: 'fixApplied'; wards: { from: string; to: string }[] }
  /** The fix was reset: the corridors that were warded. */
  | { type: 'fixReset'; wards: { from: string; to: string }[] }
  /** The replay showed one more step (the ghost walks it). */
  | { type: 'replayStep'; index: number; from: string; to: string }
  | { type: 'replayEnded' }
  /** A decoy's lantern lights because the replay reached its room. */
  | { type: 'lanternLit'; room: string; alarmAtStep: number | null };

const wardsOf = (maze: Maze): { from: string; to: string }[] => [...maze.corridors.values()].filter((c) => c.state === 'warded').map((c) => ({ from: c.from, to: c.to }));
const same = <T,>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

export function deriveEvents(prev: MotionState | null, next: MotionState, action: RunAction | null): MotionEvent[] {
  const events: MotionEvent[] = [];
  const { maze, run } = next;
  if (prev === null) return events;
  const sameMaze = prev.maze.tiles === maze.tiles && prev.maze.phase === maze.phase;

  // A fix approved or reset: the maze was rebuilt.
  if (prev.maze.phase !== maze.phase) {
    if (maze.phase === 'after-fix') events.push({ type: 'fixApplied', wards: wardsOf(maze) });
    else events.push({ type: 'fixReset', wards: wardsOf(prev.maze) });
    return events;
  }

  const before = prev.run.path;
  const after = run.path;
  const current = after[after.length - 1] ?? null;
  if (!same(before, after)) {
    if (before.length === 0 && after.length === 1 && current !== null) events.push({ type: 'entered', room: current });
    else if (after.length === before.length + 1 && same(before, after.slice(0, -1)) && current !== null) events.push({ type: 'moved', from: before[before.length - 1] as string, to: current, back: false });
    else if (before.length === after.length + 1 && same(after, before.slice(0, -1)) && current !== null) events.push({ type: 'moved', from: before[before.length - 1] as string, to: current, back: true });
  } else if (action !== null && current !== null) {
    // A refused move: the path did not change and the reason (the notice) did, or the keyboard said "No way out".
    const refused = (action.type === 'move' && run.notice !== prev.run.notice && run.notice !== null) || (action.type === 'note' && action.text.startsWith('No way out'));
    if (refused) {
      let ward: { from: string; to: string } | null = null;
      if (action.type === 'move') {
        const c = maze.corridors.get(`${current}>${action.room}`);
        if (c !== undefined && c.state === 'warded') ward = { from: c.from, to: c.to };
      }
      events.push({ type: 'blocked', room: current, ward });
    }
  }

  if (sameMaze) {
    const was = revealed(prev.maze, prev.run);
    const now = revealed(maze, run);
    const added = [...now].filter((id) => !was.has(id)).sort();
    if (added.length > 0) events.push({ type: 'revealed', rooms: added });
  }

  const k0 = keysFor(prev.maze, prev.run);
  const k1 = keysFor(maze, run);
  if (k1.identityKeys.length > k0.identityKeys.length && current !== null) events.push({ type: 'keyGranted', kind: 'skeleton', room: current });
  if (k0.adminKey === null && k1.adminKey !== null) events.push({ type: 'keyGranted', kind: 'cursed', room: k1.adminKey.room });
  if (prev.run.status !== 'won' && run.status === 'won' && current !== null) events.push({ type: 'won', room: current });

  const r0 = prev.run.replay?.index ?? null;
  const r1 = run.replay?.index ?? null;
  if (maze.replay !== null && r1 !== null && r1 > (r0 ?? 0)) {
    const from = maze.replay.nodes[r1 - 1];
    const to = maze.replay.nodes[r1];
    if (from !== undefined && to !== undefined) events.push({ type: 'replayStep', index: r1, from, to });
  }
  if (r0 !== null && r1 === null) events.push({ type: 'replayEnded' });

  for (const decoy of maze.decoys) {
    if (decoyState(prev.maze, prev.run, decoy) !== 'lit' && decoyState(maze, run, decoy) === 'lit') {
      events.push({ type: 'lanternLit', room: decoy.room, alarmAtStep: decoy.firstAlertedStep });
    }
  }
  return events;
}
