import { stepLogged } from '@hauntedcloud/engine';
import { describe, expect, it } from 'vitest';
import { houseInput } from '../testing/helpers';
import { UNLOGGED_MARKER_ALPHA } from './constants';
import { buildMaze } from './layout';
import { markerAlpha } from './marker';
import { newRun, step } from './run';
import { scoreOf } from './score';
import type { Maze, Run } from './types';

const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;

function play(maze: Maze, upTo = Infinity): Run {
  const nodes = (maze.topPath?.nodes ?? []).filter((n) => n !== 'internet');
  let run = step(maze, newRun(), { type: 'choose-entry', room: nodes[0] as string });
  for (const n of nodes.slice(1, upTo)) run = step(maze, run, { type: 'move', room: n });
  return run;
}

describe('corridors carry the engine step value of logged', () => {
  it.each(HOUSES)('%s: every corridor equals stepLogged over the edges of its pair, and every listed step equals its corridor', (id) => {
    const input = houseInput(id);
    const maze = buildMaze(input);
    for (const c of maze.corridors.values()) {
      const edges = input.graph.edges.filter((e) => e.from === c.from && e.to === c.to);
      expect(c.logged, `${id} ${c.id}`).toBe(stepLogged(edges));
    }
    for (const path of input.attackPaths) {
      for (const s of path.steps) {
        const corridor = maze.corridors.get(`${s.from}>${s.to}`);
        if (corridor !== undefined) expect(corridor.logged, `${id} ${path.id} ${s.from}`).toBe(s.logged);
      }
    }
  });

  it('the Manor corridor into the bucket is not logged, so it is an invisible corridor', () => {
    const maze = buildMaze(houseInput('manor'));
    expect(maze.corridors.get('identity:aws_iam_role.web>data:aws_s3_bucket.customers')?.logged).toBe(false);
    expect(maze.corridors.get('compute:aws_instance.web>identity:aws_iam_role.web')?.logged).toBeNull();
  });
});

describe('detection never changes the game', () => {
  it.each(HOUSES)('%s: par, score and the corridor set equal those of the same maze without detection', (id) => {
    const input = houseInput(id);
    const withDetection = buildMaze(input);
    const stripped = buildMaze({ ...input, graph: { ...input.graph, edges: input.graph.edges.map((e) => ({ ...e, logged: null })) }, detection: { edges: [], paths: [] } });
    expect(withDetection.par).toBe(stripped.par);
    expect([...withDetection.corridors.keys()]).toEqual([...stripped.corridors.keys()]);
    expect([...withDetection.rooms.values()].map((r) => [r.id, r.rect])).toEqual([...stripped.rooms.values()].map((r) => [r.id, r.rect]));
    const run = play(withDetection);
    expect(scoreOf(withDetection, run)).toEqual(scoreOf(stripped, play(stripped)));
  });
});

describe('the marker is translucent only after a step that is not logged', () => {
  it('Manor: unlogged network step, unknown runs-as step, unlogged read', () => {
    const maze = buildMaze(houseInput('manor'));
    expect(markerAlpha(maze, newRun())).toBe(1);
    expect(markerAlpha(maze, play(maze, 1))).toBe(UNLOGGED_MARKER_ALPHA); // internet to the instance: not logged
    expect(markerAlpha(maze, play(maze, 2))).toBe(1); // runs-as: unknown
    expect(markerAlpha(maze, play(maze, 3))).toBe(UNLOGGED_MARKER_ALPHA); // the bucket read: not logged
  });
  it('Asylum: the last step (the secret read) is logged, so the marker is opaque', () => {
    const maze = buildMaze(houseInput('asylum'));
    const nodes = maze.topPath!.nodes.filter((n) => n !== 'internet').length;
    expect(markerAlpha(maze, play(maze, nodes))).toBe(1);
  });
  it('the replay step decides while it is on screen', () => {
    const maze = buildMaze(houseInput('manor'));
    const run: Run = { ...newRun(), replay: { index: 3 } };
    expect(markerAlpha(maze, run)).toBe(UNLOGGED_MARKER_ALPHA);
    expect(markerAlpha(maze, { ...run, replay: { index: 2 } })).toBe(1);
  });
});

describe('the top route first seen text comes from the engine', () => {
  it.each(HOUSES)('%s: topDetection is the engine result of the top path', (id) => {
    const input = houseInput(id);
    const maze = buildMaze(input);
    expect(maze.topDetection).toEqual(input.detection.paths.find((p) => p.id === maze.topPath?.id));
    expect(maze.topDetection).not.toBeNull();
  });
});
