/**
 * Haunt mode rules: one Run over one Maze. Pure functions; every refusal returns the same run with only `notice` changed.
 * Everything derived (keys, revealed rooms, score) is a function of the move log, so undo is exact by construction.
 */
import { stepLogged, type EntryPoint } from '@hauntedcloud/engine';
import { revealed } from './reveal';
import type { Corridor, Maze, Move, Run, RunAction, RunStatus, StepFacts } from './types';

export const PASSABLE = new Set<Corridor['state']>(['open', 'maybe', 'residual', 'new']);

export function newRun(): Run {
  return { entry: null, path: [], moves: [], status: 'choosing', blast: null, replay: null, notice: null };
}

export const currentRoom = (run: Run): string | null => run.path[run.path.length - 1] ?? null;

/** The facts of the first step (`internet` to the chosen entry point), copied from the engine's EntryPoint. */
export function entryFacts(info: EntryPoint): StepFacts {
  const primary = info.edges[0]!;
  return {
    kinds: info.edges.map((e) => e.kind),
    kind: primary.kind,
    technique: primary.technique,
    weight: primary.weight,
    confidence: info.confidence,
    logged: stepLogged(info.edges),
    evidence: primary.evidence,
  };
}

export const corridorFacts = (c: Corridor): StepFacts => ({
  kinds: c.kinds,
  kind: c.kind,
  technique: c.technique,
  weight: c.weight,
  confidence: c.confidence,
  logged: c.logged,
  evidence: c.evidence,
});

/** Passable exits from `room` to rooms not yet visited. */
function hasExit(maze: Maze, room: string, visited: ReadonlySet<string>): boolean {
  for (const c of maze.corridors.values()) {
    if (c.from !== room || visited.has(c.to) || !PASSABLE.has(c.state)) continue;
    if (maze.rooms.get(c.to)?.state === 'sealed') continue;
    return true;
  }
  return false;
}

export function statusOf(maze: Maze, path: readonly string[]): RunStatus {
  const last = path[path.length - 1];
  if (last === undefined) return 'choosing';
  if (maze.rooms.get(last)?.isCrownJewel === true) return 'won';
  return hasExit(maze, last, new Set(path)) ? 'playing' : 'stuck';
}


/** "Replaying P2: passes the task role." when the replayed path is not the top path (it is the first listed path through a decoy holder); empty otherwise. */
function replayWhy(maze: Maze): string {
  const path = maze.replay;
  if (path === null || path === maze.topPath) return '';
  const holders = new Set(maze.decoys.map((d) => d.room));
  const room = path.nodes.find((n) => holders.has(n));
  return `Replaying ${path.id}: passes the ${room === undefined ? 'decoy holder' : nameOf(maze, room)}. `;
}

const refuse = (run: Run, notice: string): Run => ({ ...run, notice });
const nameOf = (maze: Maze, id: string): string => maze.rooms.get(id)?.name ?? id;

export function step(maze: Maze, run: Run, action: RunAction): Run {
  switch (action.type) {
    case 'choose-entry': {
      if (run.status !== 'choosing') return refuse(run, 'A run is already under way. Restart to choose another entry point.');
      const room = maze.rooms.get(action.room);
      if (room === undefined || !room.isEntryPoint) return refuse(run, `${action.room} is not an entry point.`);
      if (room.state === 'sealed') return refuse(run, `${room.name} is no longer reachable from the internet.`);
      const info = maze.entryPointInfo.get(action.room);
      if (info === undefined) return refuse(run, `${room.name} has no entry step.`);
      const move: Move = { from: 'internet', to: room.id, corridorId: null, step: entryFacts(info) };
      const path = [room.id];
      return { ...run, entry: room.id, path, moves: [move], status: statusOf(maze, path), notice: `Entered through ${room.name}.` };
    }
    case 'move': {
      if (run.status === 'choosing') return refuse(run, 'Choose an entry point first.');
      if (run.status === 'won') return refuse(run, 'The run is over. Restart to play again.');
      const from = currentRoom(run) as string;
      const target = maze.rooms.get(action.room);
      const corridor = maze.corridors.get(`${from}>${action.room}`);
      if (target === undefined || corridor === undefined) return refuse(run, `Not connected: no corridor from ${nameOf(maze, from)} to ${target?.name ?? action.room}.`);
      if (run.path.includes(action.room)) return refuse(run, `Already visited ${target.name}.`);
      if (corridor.state === 'warded') return refuse(run, `Sealed by fix: the corridor to ${target.name} is closed.`);
      if (target.state === 'sealed') return refuse(run, `${target.name} is no longer reachable from the internet.`);
      const path = [...run.path, action.room];
      const move: Move = { from, to: action.room, corridorId: corridor.id, step: corridorFacts(corridor) };
      const status = statusOf(maze, path);
      const notice = status === 'won' ? `You reached ${target.name}.` : status === 'stuck' ? `Stuck at ${target.name}: no way forward.` : `Moved to ${target.name}.`;
      return { ...run, path, moves: [...run.moves, move], status, notice };
    }
    case 'undo': {
      if (run.moves.length === 0) return refuse(run, 'Nothing to undo.');
      const path = run.path.slice(0, -1);
      return { ...run, entry: path[0] ?? null, path, moves: run.moves.slice(0, -1), status: statusOf(maze, path), notice: 'Moved back.' };
    }
    case 'note':
      return refuse(run, action.text);
    case 'restart':
      return { ...newRun(), notice: 'Run restarted.' };
    case 'toggle-blast': {
      if (action.room === null || run.blast === action.room) return { ...run, blast: null, notice: 'Blast radius view off.' };
      if (!revealed(maze, run).has(action.room)) return refuse(run, 'That room has not been revealed yet.');
      return { ...run, blast: action.room, notice: `Blast radius view from ${nameOf(maze, action.room)}.` };
    }
    case 'replay-start':
      if (maze.replay === null) return refuse(run, 'No route to a crown jewel exists, so there is nothing to replay.');
      return {
        ...run,
        replay: { index: 0 },
        notice: maze.replay === maze.topPath ? 'Replay of the top attack path started.' : `${replayWhy(maze)}Replay started.`,
      };
    case 'replay-next': {
      if (run.replay === null || maze.replay === null) return run;
      const total = maze.replay.steps.length;
      const index = Math.min(total, run.replay.index + 1);
      return { ...run, replay: { index }, notice: `${replayWhy(maze)}${index >= total ? 'Replay finished.' : `Replay step ${index} of ${total}.`}` };
    }
    case 'replay-stop':
      return { ...run, replay: null, notice: 'Replay stopped.' };
  }
}
