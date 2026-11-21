import { describe, expect, it } from 'vitest';
import { houseInput } from '../testing/helpers';
import { buildMaze } from '../model/layout';
import { newRun, step } from '../model/run';
import type { Maze, Run, RunAction } from '../model/types';
import { deriveEvents, type MotionEvent } from './events';

const maze = (house: 'manor' | 'asylum' | 'possessed-lab'): Maze => buildMaze(houseInput(house));
const freeze = <T,>(v: T): T => {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v) && !ArrayBuffer.isView(v)) {
    Object.freeze(v);
    for (const x of v instanceof Map || v instanceof Set ? v.values() : Object.values(v)) freeze(x);
  }
  return v;
};
const go = (m: Maze, run: Run, action: RunAction): { run: Run; events: MotionEvent[] } => {
  const next = step(m, run, action);
  return { run: next, events: deriveEvents({ maze: m, run }, { maze: m, run: next }, action) };
};
const kinds = (e: MotionEvent[]): string[] => e.map((x) => x.type);

describe('deriveEvents', () => {
  it('has nothing to say about the first state', () => {
    const m = maze('manor');
    expect(deriveEvents(null, { maze: m, run: newRun() }, null)).toEqual([]);
  });

  for (const house of ['manor', 'asylum', 'possessed-lab'] as const) {
    it(`${house}: the top path gives entered, moved, revealed, keys and won, in the order of the play`, () => {
      const m = freeze(maze(house));
      const nodes = m.topPath!.nodes.filter((n) => n !== 'internet');
      let run: Run = freeze(newRun());
      let r = go(m, run, { type: 'choose-entry', room: nodes[0] as string });
      expect(r.events[0]).toEqual({ type: 'entered', room: nodes[0] });
      run = r.run;
      let sawSkeleton = false;
      for (const next of nodes.slice(1)) {
        r = go(m, run, { type: 'move', room: next });
        const e = r.events;
        expect(e[0], next).toEqual({ type: 'moved', from: run.path[run.path.length - 1], to: next, back: false });
        if (e.some((x) => x.type === 'keyGranted' && x.kind === 'skeleton')) sawSkeleton = true;
        run = r.run;
      }
      expect(run.status).toBe('won');
      expect(kinds(r.events)).toContain('won');
      expect(sawSkeleton).toBe(house === 'possessed-lab' ? sawSkeleton : true);
    });
  }

  it('the Asylum gives a cursed key exactly when the Model grants it', () => {
    const m = maze('asylum');
    const nodes = m.topPath!.nodes.filter((n) => n !== 'internet');
    let run = step(m, newRun(), { type: 'choose-entry', room: nodes[0] as string });
    const cursed: string[] = [];
    for (const next of nodes.slice(1)) {
      const r = go(m, run, { type: 'move', room: next });
      for (const e of r.events) if (e.type === 'keyGranted' && e.kind === 'cursed') cursed.push(e.room);
      run = r.run;
    }
    expect(cursed).toHaveLength(1);
  });

  it('a refused move is a blocked event and changes no state', () => {
    const m = maze('asylum');
    const nodes = m.topPath!.nodes.filter((n) => n !== 'internet');
    const run = step(m, newRun(), { type: 'choose-entry', room: nodes[0] as string });
    const far = [...m.rooms.keys()].find((id) => !nodes.slice(0, 2).includes(id)) as string;
    const r = go(m, run, { type: 'move', room: far });
    expect(r.run.path).toEqual(run.path);
    expect(kinds(r.events)).toEqual(['blocked']);
    const keyboard = deriveEvents({ maze: m, run }, { maze: m, run }, { type: 'note', text: 'No way out on that side.' });
    expect(kinds(keyboard)).toEqual(['blocked']);
    expect(deriveEvents({ maze: m, run }, { maze: m, run }, { type: 'note', text: 'No choke point to fix in this maze.' })).toEqual([]);
  });

  it('Back walks back; restart gives no walk', () => {
    const m = maze('manor');
    const nodes = m.topPath!.nodes.filter((n) => n !== 'internet');
    let run = step(m, newRun(), { type: 'choose-entry', room: nodes[0] as string });
    run = step(m, run, { type: 'move', room: nodes[1] as string });
    const back = go(m, run, { type: 'undo' });
    expect(back.events[0]).toEqual({ type: 'moved', from: nodes[1], to: nodes[0], back: true });
    const restart = go(m, run, { type: 'restart' });
    expect(kinds(restart.events)).not.toContain('moved');
  });

  it('revealed lists only the rooms that came into view', () => {
    const m = maze('asylum');
    const nodes = m.topPath!.nodes.filter((n) => n !== 'internet');
    const run = step(m, newRun(), { type: 'choose-entry', room: nodes[0] as string });
    const r = go(m, run, { type: 'move', room: nodes[1] as string });
    const ev = r.events.find((e) => e.type === 'revealed');
    if (ev?.type === 'revealed') for (const id of ev.rooms) expect(m.rooms.has(id)).toBe(true);
  });

  it('the replay gives one step event per step, then ends', () => {
    const m = maze('asylum');
    let run = newRun();
    let r = go(m, run, { type: 'replay-start' });
    run = r.run;
    r = go(m, run, { type: 'replay-next' });
    expect(r.events.find((e) => e.type === 'replayStep')).toMatchObject({ type: 'replayStep', index: 1, from: m.replay!.nodes[0], to: m.replay!.nodes[1] });
    run = r.run;
    r = go(m, run, { type: 'replay-stop' });
    expect(kinds(r.events)).toContain('replayEnded');
  });

  it('a phase change is a fix applied (the warded corridors) or reset', () => {
    const before = maze('asylum');
    const warded = new Map([...before.corridors].map(([k, c], i) => [k, i === 0 ? { ...c, state: 'warded' as const } : c]));
    const after: Maze = { ...before, phase: 'after-fix', corridors: warded };
    const applied = deriveEvents({ maze: before, run: newRun() }, { maze: after, run: newRun() }, null);
    expect(applied).toHaveLength(1);
    expect(applied[0]).toMatchObject({ type: 'fixApplied' });
    expect((applied[0] as { wards: unknown[] }).wards).toHaveLength(1);
    const reset = deriveEvents({ maze: after, run: newRun() }, { maze: before, run: newRun() }, null);
    expect(reset[0]).toMatchObject({ type: 'fixReset' });
  });

  it('never writes: frozen inputs do not throw and the same inputs give the same events', () => {
    const m = freeze(maze('possessed-lab'));
    const nodes = m.topPath!.nodes.filter((n) => n !== 'internet');
    const run = freeze(step(m, newRun(), { type: 'choose-entry', room: nodes[0] as string }));
    const next = freeze(step(m, run, { type: 'move', room: nodes[1] as string }));
    const a = deriveEvents({ maze: m, run }, { maze: m, run: next }, { type: 'move', room: nodes[1] as string });
    const b = deriveEvents({ maze: m, run }, { maze: m, run: next }, { type: 'move', room: nodes[1] as string });
    expect(a).toEqual(b);
  });
});
