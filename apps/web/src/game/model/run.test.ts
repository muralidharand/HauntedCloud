import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbAnalysisCase } from '../../../../../packages/engine/test/properties/analysis-generators';
import { houseInput, inputFromGraph } from '../testing/helpers';
import { exitsOf, pickExit } from './directions';
import { keysFor } from './keys';
import { buildMaze } from './layout';
import { revealed } from './reveal';
import { newRun, PASSABLE, step } from './run';
import { playerWeight, ratingFor, scoreOf } from './score';
import type { Maze, Run, RunAction } from './types';

const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;
const sameRun = (a: Run, b: Run): boolean => JSON.stringify({ ...a, notice: null }) === JSON.stringify({ ...b, notice: null });

/** Play the engine's top path through the model's own move function. */
function playTopPath(maze: Maze, stopAfter = Infinity): Run {
  const nodes = (maze.topPath?.nodes ?? []).filter((n) => n !== 'internet');
  let run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
  for (const n of nodes.slice(1, stopAfter)) run = step(maze, run, { type: 'move', room: n });
  return run;
}

describe('the top attack path is a winnable route', () => {
  it.each(HOUSES)('%s: playing it wins and scores exactly par', (id) => {
    const maze = buildMaze(houseInput(id));
    const run = playTopPath(maze);
    expect(run.status).toBe('won');
    expect(playerWeight(run)).toBe(maze.par);
    expect(scoreOf(maze, run).rating).toBe('perfect');
    expect(run.moves.map((m) => m.step.technique)).toEqual(maze.topPath!.steps.map((s) => s.technique));
  });
  it('holds on generated graphs', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const maze = buildMaze(inputFromGraph(graph, pins));
        fc.pre(maze.topPath !== null);
        const run = playTopPath(maze);
        expect(run.status).toBe('won');
        expect(playerWeight(run)).toBe(maze.par);
      }),
      { numRuns: 150 },
    );
  });
});

describe('rules of play', () => {
  const maze = buildMaze(houseInput('asylum'));
  const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet');
  it('refuses a move before an entry point is chosen', () => {
    const run = step(maze, newRun(), { type: 'move', room: nodes[1] as string });
    expect(run.path).toEqual([]);
    expect(run.notice).toMatch(/entry point first/);
  });
  it('refuses a room that is not an entry point as the start', () => {
    const run = step(maze, newRun(), { type: 'choose-entry', room: nodes[2] as string });
    expect(run.status).toBe('choosing');
    expect(run.notice).toMatch(/not an entry point/);
  });
  it('refuses moves with no corridor, against the direction, and back to a visited room', () => {
    const run = playTopPath(maze, 3);
    expect(run.status).toBe('playing');
    const at = run.path[run.path.length - 1] as string;
    const back = step(maze, run, { type: 'move', room: run.path[run.path.length - 2] as string });
    expect(sameRun(back, run)).toBe(true);
    expect(back.notice).toMatch(/Already visited|Not connected/);
    const nowhere = step(maze, run, { type: 'move', room: at });
    expect(sameRun(nowhere, run)).toBe(true);
    const far = step(maze, run, { type: 'move', room: nodes[nodes.length - 1] as string });
    expect(sameRun(far, run)).toBe(true);
    expect(far.notice).toMatch(/Not connected/);
  });
  it('shows the real technique and evidence of every move', () => {
    const run = playTopPath(maze);
    run.moves.forEach((m, i) => {
      const s = maze.topPath!.steps[i]!;
      expect(m.step.technique).toBe(s.technique);
      expect(m.step.evidence).toEqual(s.evidence);
      expect(m.step.kind).toBe(s.kind);
    });
  });
  it('a won run accepts no more moves; restart gives a fresh run', () => {
    const run = playTopPath(maze);
    expect(step(maze, run, { type: 'move', room: nodes[0] as string }).notice).toMatch(/over/);
    expect(sameRun(step(maze, run, { type: 'restart' }), newRun())).toBe(true);
  });
  it('undo restores the previous run exactly', () => {
    const a = playTopPath(maze, 3);
    const b = step(maze, a, { type: 'move', room: nodes[3] as string });
    expect(b.path.length).toBe(a.path.length + 1);
    expect(sameRun(step(maze, b, { type: 'undo' }), a)).toBe(true);
    const first = playTopPath(maze, 1);
    expect(sameRun(step(maze, first, { type: 'undo' }), newRun())).toBe(true);
  });
  it('replay never changes the run', () => {
    const a = playTopPath(maze, 3);
    let r = step(maze, a, { type: 'replay-start' });
    r = step(maze, r, { type: 'replay-next' });
    r = step(maze, r, { type: 'replay-next' });
    expect(r.replay?.index).toBe(2);
    expect(r.path).toEqual(a.path);
    expect(r.moves).toEqual(a.moves);
    expect(step(maze, r, { type: 'replay-stop' }).replay).toBeNull();
  });
  it('conditional corridors are passable and flagged', () => {
    const states = new Set([...maze.corridors.values()].map((c) => c.state));
    expect([...states].every((s) => PASSABLE.has(s))).toBe(true);
  });
});

describe('keys (display only)', () => {
  const maze = buildMaze(houseInput('asylum'));
  const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet');
  const fn = 'identity:aws_iam_role.fn';
  const admin = 'identity:aws_iam_role.admin';
  it('the asylum fn role gives a skeleton key and no cursed key', () => {
    const run = playTopPath(maze, nodes.indexOf(fn) + 1);
    expect(run.path[run.path.length - 1]).toBe(fn);
    const keys = keysFor(maze, run);
    expect(keys.identityKeys).toEqual([fn]);
    expect(keys.adminKey).toBeNull();
  });
  it('crossing the fn role to admin role pass-role step gives the cursed key', () => {
    const run = playTopPath(maze, nodes.indexOf(admin) + 1);
    const keys = keysFor(maze, run);
    expect(run.moves[run.moves.length - 1]!.step.kinds).toContain('pass-role');
    expect(keys.adminKey).not.toBeNull();
    expect(keys.adminKey!.reason).toBe('privilege-step');
  });
  it('entering an admin-equivalent identity gives it too, and keys never change the allowed moves', () => {
    expect(maze.rooms.get(admin)!.isAdminEquivalent).toBe(true);
    const run = playTopPath(maze);
    expect(keysFor(maze, run).adminKey).not.toBeNull();
    const withoutKeys = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
    expect(withoutKeys.status).toBe('playing');
  });
  it('a plain compute room gives no keys', () => {
    const run = playTopPath(maze, 2);
    expect(keysFor(maze, run)).toEqual({ identityKeys: [], adminKey: null });
  });
});

describe('score', () => {
  it('ratings at the boundaries', () => {
    expect(ratingFor(10, 10)).toBe('perfect');
    expect(ratingFor(15, 10)).toBe('good');
    expect(ratingFor(15.1, 10)).toBe('wandering');
  });
  it('has no rating without par', () => {
    const maze = buildMaze(inputFromGraph({ version: 1, nodes: [], edges: [] } as never));
    expect(scoreOf(maze, newRun()).rating).toBeNull();
  });
});

describe('fog of war and exits', () => {
  it('reveals only entry points, visited rooms, the current room and its direct neighbours', () => {
    const maze = buildMaze(houseInput('possessed-lab'));
    const run = playTopPath(maze, 3);
    const seen = revealed(maze, run);
    const current = run.path[run.path.length - 1]!;
    const allowed = new Set<string>([...maze.entryPoints, ...run.path]);
    for (const c of maze.corridors.values()) if (c.from === current) allowed.add(c.to);
    expect([...seen].every((r) => allowed.has(r))).toBe(true);
    const hidden = [...maze.rooms.keys()].filter((r) => !seen.has(r));
    expect(hidden.length).toBeGreaterThan(0);
  });
  it('arrow keys pick the exit through that side of the room', () => {
    const maze = buildMaze(houseInput('asylum'));
    const run = playTopPath(maze, 2);
    const exits = exitsOf(maze, run);
    expect(exits.length).toBeGreaterThan(0);
    for (const e of exits) {
      const dir = ({ N: 'up', S: 'down', W: 'left', E: 'right' } as const)[e.side];
      expect(pickExit(maze, run, dir)).not.toBeNull();
    }
  });
});

describe('random play never breaks the rules', () => {
  const arbAction = fc.record({ kind: fc.integer({ min: 0, max: 5 }), pick: fc.nat(100) });
  it('keeps the run valid, never reveals a far room, and undo is exact', () => {
    fc.assert(
      fc.property(arbAnalysisCase, fc.array(arbAction, { maxLength: 30 }), ({ graph, pins }, actions) => {
        const maze = buildMaze(inputFromGraph(graph, pins));
        const ids = [...maze.rooms.keys()];
        fc.pre(ids.length > 0);
        let run = newRun();
        for (const a of actions) {
          const cur = run.path[run.path.length - 1];
          const outs = [...maze.corridors.values()].filter((c) => c.from === cur).map((c) => c.to);
          const pool = a.kind === 0 && maze.entryPoints.length > 0 ? [...maze.entryPoints] : a.kind > 0 && a.pick % 3 > 0 && outs.length > 0 ? outs : ids;
          const room = pool[a.pick % pool.length] as string;
          const action: RunAction =
            a.kind === 0 ? { type: 'choose-entry', room } : a.kind <= 3 ? { type: 'move', room } : a.kind === 4 ? { type: 'undo' } : { type: 'restart' };
          const before = run;
          run = step(maze, run, action);
          // path is a walk over passable corridors, no repeats, one move per room
          expect(new Set(run.path).size).toBe(run.path.length);
          expect(run.moves.length).toBe(run.path.length);
          run.path.forEach((r, i) => {
            if (i === 0) expect(maze.rooms.get(r)?.isEntryPoint).toBe(true);
            else {
              const c = maze.corridors.get(`${run.path[i - 1]}>${r}`);
              expect(c).toBeDefined();
              expect(PASSABLE.has(c!.state)).toBe(true);
            }
          });
          if (run.status === 'won') expect(maze.rooms.get(run.path[run.path.length - 1] as string)!.isCrownJewel).toBe(true);
          // fog
          const current = run.path[run.path.length - 1];
          const allowed = new Set<string>([...maze.entryPoints, ...run.path]);
          if (current !== undefined) for (const c of maze.corridors.values()) if (c.from === current) allowed.add(c.to);
          for (const r of revealed(maze, run)) expect(allowed.has(r)).toBe(true);
          // undo of a successful move is exact
          if (action.type === 'move' && run.path.length === before.path.length + 1) expect(sameRun(step(maze, run, { type: 'undo' }), before)).toBe(true);
          // a refusal changes only the notice
          if (action.type !== 'restart' && run.path.length === before.path.length && action.type !== 'undo') expect(sameRun(run, before)).toBe(true);
        }
      }),
      { numRuns: 200 },
    );
  });
});
