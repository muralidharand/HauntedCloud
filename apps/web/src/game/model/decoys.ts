/**
 * Decoys in the maze (lantern-traps; game-design.md "Lantern states"). A decoy is a prop in the holder's room, never a room of its
 * own: it changes no layout, par, score, reveal, fog or blast radius. Every number is the engine's (`scan().decoys`);
 * the model only decides which room shows the prop and whether the replay has reached it. Plain terms; the themed name
 * lives in packages/theme.
 */
import type { AttackPath, DecoyResult, SecurityGraph } from '@hauntedcloud/engine';
import type { Decoy, DecoyState, Maze, Room, Run } from './types';

/** The decoys of an engine scan that have a holder room in this maze, sorted by node id. */
export function decoysFor(results: readonly DecoyResult[], graph: SecurityGraph, rooms: ReadonlyMap<string, Room>): Decoy[] {
  const names = new Map(graph.nodes.map((n) => [n.id, n.name]));
  return results
    .flatMap((r): Decoy[] =>
      r.holder !== null && rooms.has(r.holder)
        ? [{ id: r.node, name: names.get(r.node) ?? r.node, kind: r.kind, room: r.holder, detectedAtStep: r.detectedAtStep, firstAlertedStep: r.firstAlertedStep }]
        : [],
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The path "Watch the ghost" replays: the top path, unless a decoy exists and the top path passes none of the holder rooms. Then it is
 * the first listed path (engine ranking order) that does, so the replay reaches the decoy. Nothing is ranked or scored here.
 */
export function replayFor(top: AttackPath | null, attackPaths: readonly AttackPath[], decoys: readonly Decoy[]): AttackPath | null {
  if (top === null || decoys.length === 0) return top;
  const holders = new Set(decoys.map((d) => d.room));
  if (top.nodes.some((n) => holders.has(n))) return top;
  return attackPaths.find((p) => p.nodes.some((n) => holders.has(n))) ?? top;
}

/** The same maze with the decoys of another scan (the engine's re-scan of an approved decoy). Layout, corridors and numbers are untouched. */
export function withDecoys(maze: Maze, results: readonly DecoyResult[], graph: SecurityGraph, attackPaths: readonly AttackPath[]): Maze {
  const decoys = decoysFor(results, graph, maze.rooms);
  return { ...maze, decoys, replay: replayFor(maze.topPath, attackPaths, decoys) };
}

/**
 * `blind` when no log would record a touch; `lit` while the replay of the top attack path has reached the holder's room;
 * else `waiting`. A holder that is not on the top path is never reached by the replay.
 */
export function decoyState(maze: Maze, run: Run, decoy: Decoy): DecoyState {
  if (decoy.detectedAtStep === null) return 'blind';
  if (run.replay === null || maze.replay === null) return 'waiting';
  const at = maze.replay.nodes.indexOf(decoy.room);
  return at >= 1 && run.replay.index >= at ? 'lit' : 'waiting';
}
