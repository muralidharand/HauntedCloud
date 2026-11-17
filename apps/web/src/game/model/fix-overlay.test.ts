import { edgeKey, proposeFixes, validateFixes } from '@hauntedcloud/engine';
import { describe, expect, it } from 'vitest';
import { edge, graphOf, houseSession, inputFromGraph, mazeViolations, node } from '../testing/helpers';
import { exitsOf, pickExit } from './directions';
import { inputFromResult, inputFromSession } from './engine-input';
import { applyFix, fixResultFor, type FixResultInput } from './fix-overlay';
import { buildMaze } from './layout';
import { newRun, step } from './run';

const NUMBERS = { jewelsBefore: 1, jewelsAfter: 1, pathsBefore: 1, pathsAfter: 1, topRiskBefore: 1, topRiskAfter: 1 };

function asylumFix() {
  const session = houseSession('asylum');
  const ctx = session.remediation!;
  const plan = proposeFixes(ctx, { kind: 'fixSet' });
  const validation = validateFixes(ctx, plan).combined;
  const outcome = fixResultFor(ctx, plan, validation);
  if (!outcome.ok) throw new Error(outcome.reason);
  const before = buildMaze(inputFromSession(session));
  return { before, fix: outcome.fix, validation, after: applyFix(before, outcome.fix) };
}

describe('the Asylum after its approved fix', () => {
  const { before, fix, validation, after } = asylumFix();

  it('seals exactly the corridors whose edges the engine removed, and none is passable', () => {
    const removed = new Set(validation.edges.removed);
    const warded = [...after.corridors.values()].filter((c) => c.state === 'warded');
    expect(warded.length).toBeGreaterThan(0);
    for (const c of warded) expect(c.edgeIds.every((id) => removed.has(id))).toBe(true);
    // every removed edge between two rooms is inside a warded corridor
    const inWarded = new Set(warded.flatMap((c) => c.edgeIds));
    for (const id of removed) {
      const [from, , to] = id.split('|');
      if (before.rooms.has(from as string) && before.rooms.has(to as string)) expect(inWarded.has(id)).toBe(true);
    }
    for (const c of warded) {
      const run = { ...newRun(), status: 'playing' as const, path: [c.from], moves: [] };
      expect(step(after, run, { type: 'move', room: c.to }).notice).toMatch(/Sealed by fix/);
    }
  });
  it('keeps every room rectangle, ring and existing route', () => {
    for (const [id, room] of before.rooms) {
      expect(after.rooms.get(id)!.rect).toEqual(room.rect);
      expect(after.rooms.get(id)!.ring).toBe(room.ring);
    }
    for (const link of before.links) {
      const now = after.links.find((l) => l.a === link.a && l.b === link.b);
      expect(now?.route).toEqual(link.route);
    }
    expect(mazeViolations(after)).toEqual([]);
  });
  it('has no winnable route: the engine lists no path and a search in the test finds none', () => {
    expect(after.phase).toBe('after-fix');
    expect(after.noRoute).toBe(true);
    expect(after.topPath).toBeNull();
    const open = [...after.corridors.values()].filter((c) => c.state !== 'warded');
    const reach = new Set<string>(after.entryPoints.filter((e) => after.rooms.get(e)!.state === 'normal'));
    let grew = true;
    while (grew) {
      grew = false;
      for (const c of open) if (reach.has(c.from) && !reach.has(c.to) && after.rooms.get(c.to)!.state === 'normal') { reach.add(c.to); grew = true; };
    }
    expect(after.crownJewels.filter((j) => reach.has(j))).toEqual([]);
  });
  it('seals the rooms that no entry point reaches any more, and only those', () => {
    const afterHops = inputFromResult(fix.after).hops;
    for (const room of after.rooms.values()) expect(room.state === 'sealed').toBe(!afterHops.has(room.id));
    expect([...after.rooms.values()].some((r) => r.state === 'sealed')).toBe(true);
  });
  it('carries the validation numbers untouched', () => {
    expect(fix.numbers.jewelsBefore).toBe(validation.reachability.jewelsBefore.length);
    expect(fix.numbers.jewelsAfter).toBe(0);
  });
});

describe('fix overlay on small graphs', () => {
  const base = [node('entry:e', 'entry'), node('compute:c', 'compute'), node('identity:i', 'identity'), node('data:d', 'data', 0.9)];
  const beforeEdges = [edge('internet', 'entry:e'), edge('entry:e', 'compute:c', 'invoke'), edge('compute:c', 'identity:i', 'runs-as'), edge('identity:i', 'data:d', 'read'), edge('compute:c', 'data:d', 'read', 4)];
  const beforeInput = inputFromGraph(graphOf(base, beforeEdges));
  const before = buildMaze(beforeInput);
  const fixFor = (edges: ReturnType<typeof edge>[], removed: string[], added: string[], residual: string[] = []): FixResultInput => {
    const input = inputFromGraph(graphOf(base, edges));
    return { after: {} as never, afterInput: input, removedEdgeIds: removed, addedEdgeIds: added, residualStepKeys: residual, numbers: NUMBERS };
  };

  it('a new edge between two rooms without a corridor gives a passable `new` corridor with a valid route', () => {
    const fresh = edge('entry:e', 'identity:i', 'assume');
    const after = applyFix(before, fixFor([...beforeEdges, fresh], [], [edgeKey(fresh)]));
    const c = after.corridors.get('entry:e>identity:i')!;
    expect(c.state).toBe('new');
    expect(after.links.some((l) => l.a === 'entry:e' && l.b === 'identity:i')).toBe(true);
    expect(mazeViolations(after)).toEqual([]);
    const run = step(after, step(after, newRun(), { type: 'choose-entry', room: 'entry:e' }), { type: 'move', room: 'identity:i' });
    expect(run.path).toEqual(['entry:e', 'identity:i']);
  });
  it('a pair with one removed and one remaining edge stays passable (residual when it is on a listed path)', () => {
    const twin = [...beforeEdges, edge('compute:c', 'data:d', 'write', 3)];
    const twinBefore = buildMaze(inputFromGraph(graphOf(base, twin)));
    const remaining = twin.filter((e) => !(e.from === 'compute:c' && e.to === 'data:d' && e.kind === 'read'));
    const after = applyFix(twinBefore, fixFor(remaining, [edgeKey(edge('compute:c', 'data:d', 'read'))], []));
    expect(after.corridors.get('compute:c>data:d')!.state).toBe('residual');
    expect(after.corridors.get('compute:c>data:d')!.kind).toBe('write');
  });
  it('a residual step key marks its corridor residual and it stays passable', () => {
    const after = applyFix(before, fixFor(beforeEdges, [], [], ['compute:c>identity:i>runs-as']));
    expect(after.corridors.get('compute:c>identity:i')!.state).toBe('residual');
  });
  it('a room whose only exit is warded is a dead end, and no keyboard direction picks the ward', () => {
    // compute:c stays reachable through a second entry point, so only the ward (not a sealed room) blocks the way.
    const nodes2 = [...base, node('entry:f', 'entry')];
    const edges2 = [...beforeEdges, edge('internet', 'entry:f'), edge('entry:f', 'compute:c', 'invoke')];
    const before2 = buildMaze(inputFromGraph(graphOf(nodes2, edges2)));
    const remaining = edges2.filter((e) => e.from !== 'entry:e' || e.to !== 'compute:c');
    const input = inputFromGraph(graphOf(nodes2, remaining));
    const after = applyFix(before2, { after: {} as never, afterInput: input, removedEdgeIds: [edgeKey(edge('entry:e', 'compute:c', 'invoke'))], addedEdgeIds: [], residualStepKeys: [], numbers: NUMBERS });
    expect(after.rooms.get('compute:c')!.state).toBe('normal');
    const run = step(after, newRun(), { type: 'choose-entry', room: 'entry:e' });
    expect(run.status).toBe('stuck');
    expect(exitsOf(after, run).map((e) => e.passable)).toEqual([false]);
    for (const d of ['up', 'down', 'left', 'right'] as const) expect(pickExit(after, run, d)).toBeNull();
  });
  it('a corridor with every edge removed is warded and its far room can be sealed', () => {
    const remaining = beforeEdges.filter((e) => e.from !== 'entry:e' || e.to !== 'compute:c');
    const removed = [edgeKey(edge('entry:e', 'compute:c', 'invoke'))];
    const after = applyFix(before, fixFor(remaining, removed, []));
    expect(after.corridors.get('entry:e>compute:c')!.state).toBe('warded');
    expect(after.rooms.get('compute:c')!.state).toBe('sealed');
    expect(after.noRoute).toBe(true);
  });
});
