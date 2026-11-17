import { blastRadius } from '@hauntedcloud/engine';
import { describe, expect, it } from 'vitest';
import { houseInput } from '../testing/helpers';
import { blastView } from './blast-view';
import { buildMaze } from './layout';
import { newRun, step } from './run';

describe('blast view', () => {
  const input = houseInput('asylum');
  const maze = buildMaze(input);
  const entry = maze.entryPoints[0] as string;
  const run = step(maze, newRun(), { type: 'choose-entry', room: entry });

  it('equals the engine blastRadius for the start room', () => {
    const view = blastView(input, maze, run, entry);
    expect(view.result).toEqual(blastRadius(input.graph, entry));
  });
  it('names only revealed rooms and counts the rest', () => {
    const view = blastView(input, maze, run, entry);
    const named = [...view.rings.values()].flat().map((r) => r.id);
    const seen = new Set(run.path.concat(maze.entryPoints));
    for (const c of maze.corridors.values()) if (c.from === entry) seen.add(c.to);
    for (const id of named) expect(seen.has(id)).toBe(true);
    const reachedInMaze = view.result.nodes.filter((n) => maze.rooms.has(n.node)).length;
    expect(named.length + view.unrevealed).toBe(reachedInMaze);
    expect(named.length + view.unrevealed + view.notShown).toBe(view.result.nodes.length);
  });
  it('is only shown from a revealed room, and turning it off restores the run', () => {
    const hidden = [...maze.rooms.keys()].find((id) => !maze.entryPoints.includes(id) && !maze.corridors.has(`${entry}>${id}`));
    const refused = step(maze, run, { type: 'toggle-blast', room: hidden as string });
    expect(refused.blast).toBeNull();
    const on = step(maze, run, { type: 'toggle-blast', room: entry });
    expect(on.blast).toBe(entry);
    const off = step(maze, on, { type: 'toggle-blast', room: entry });
    expect({ ...off, notice: null }).toEqual({ ...run, notice: null });
  });
});
