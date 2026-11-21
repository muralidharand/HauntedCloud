import { rescanFixed } from '@hauntedcloud/engine';
import { describe, expect, it } from 'vitest';
import { residualDecoys } from '../../analyst/fix';
import { loadHouseSession } from '../../analyst/house-session';
import { inputFromResult, inputFromSession } from './engine-input';
import { decoyState, withDecoys } from './decoys';
import { buildMaze } from './layout';
import { newRun, step } from './run';
import { scoreOf } from './score';
import { revealed } from './reveal';

const lab = loadHouseSession('possessed-lab');
const base = buildMaze(inputFromSession(lab));

/** The lab's first ready decoy suggestion on its top path, "approved": the engine's re-scan of the patched plan carries the decoy. */
function approvedLab() {
  const suggestion = residualDecoys(lab)[0]!;
  expect(suggestion.status).toBe('ready');
  const out = rescanFixed(lab.remediation!, suggestion.plan);
  if (!out.ok) throw new Error(out.reason);
  return { suggestion, after: out.result };
}

describe('decoys in the maze model', () => {
  it('a plan without decoys has none', () => {
    for (const id of ['manor', 'asylum', 'possessed-lab'] as const) expect(buildMaze(inputFromSession(loadHouseSession(id))).decoys).toEqual([]);
  });

  it('come only from the engine decoys of the scan, in the holder room, with the engine numbers', () => {
    const { suggestion, after } = approvedLab();
    const maze = withDecoys(base, after.decoys, after.graph, lab.result.attackPaths);
    expect(maze.decoys).toHaveLength(after.decoys.length);
    const d = maze.decoys[0]!;
    const engine = after.decoys[0]!;
    expect(d.room).toBe(engine.holder);
    expect(d.room).toBe(suggestion.holder);
    expect(d.detectedAtStep).toBe(engine.detectedAtStep);
    expect(d.firstAlertedStep).toBe(engine.firstAlertedStep);
    expect(maze.rooms.has(d.id)).toBe(false);
  });

  it('change no layout, par, score, reveal or room: the decoy is a prop', () => {
    const { after } = approvedLab();
    const maze = withDecoys(base, after.decoys, after.graph, lab.result.attackPaths);
    const { decoys: a, replay: replayAfter, ...rest } = maze;
    const { decoys: b, replay: replayBase, ...restBase } = base;
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual([]);
    expect(rest).toEqual(restBase);
    // Only the replay path may differ (it must pass the holder room); the top path, par and score do not.
    expect(replayBase).toBe(base.topPath);
    expect(replayAfter!.nodes).toContain(a[0]!.room);
    // A maze built straight from the re-scan has the same rooms and the same layout: a decoy node is never a room.
    const rebuilt = buildMaze({ ...inputFromResult(after) });
    expect([...rebuilt.rooms.keys()]).toEqual([...base.rooms.keys()]);
    expect([...rebuilt.rooms.values()].map((r) => r.rect)).toEqual([...base.rooms.values()].map((r) => r.rect));
    expect(rebuilt.par).toBe(base.par);
    let run = step(maze, newRun(), { type: 'choose-entry', room: maze.entryPoints[0]! });
    run = { ...run };
    expect(scoreOf(maze, run)).toEqual(scoreOf(base, run));
    expect([...revealed(maze, run)]).toEqual([...revealed(base, run)]);
  });

  it('tell which path the ghost replays when it is not the top path, at the start and at every step', () => {
    const { after } = approvedLab();
    const maze = withDecoys(base, after.decoys, after.graph, lab.result.attackPaths);
    const room = maze.rooms.get(maze.decoys[0]!.room)!.name;
    const why = `Replaying ${maze.replay!.id}: passes the ${room}.`;
    const started = step(maze, newRun(), { type: 'replay-start' });
    expect(started.notice).toContain(why);
    expect(step(maze, started, { type: 'replay-next' }).notice).toContain(why);
    expect(step(base, newRun(), { type: 'replay-start' }).notice).toBe('Replay of the top attack path started.');
  });

  it('are waiting until the replay reaches the holder room, then lit; blind when no log can see them', () => {
    const { after } = approvedLab();
    const maze = withDecoys(base, after.decoys, after.graph, lab.result.attackPaths);
    const d = maze.decoys[0]!;
    // The lab's top path does not pass the task role: the replay follows the first listed path that does.
    expect(maze.topPath!.nodes).not.toContain(d.room);
    const at = maze.replay!.nodes.indexOf(d.room);
    expect(at).toBeGreaterThan(0);
    expect(decoyState(maze, newRun(), d)).toBe('waiting');
    expect(decoyState(maze, { ...newRun(), replay: { index: at - 1 } }, d)).toBe('waiting');
    expect(decoyState(maze, { ...newRun(), replay: { index: at } }, d)).toBe('lit');
    expect(decoyState(maze, { ...newRun(), replay: { index: maze.replay!.steps.length } }, d)).toBe('lit');
    expect(decoyState(maze, { ...newRun(), replay: { index: at } }, { ...d, detectedAtStep: null })).toBe('blind');
  });
});
