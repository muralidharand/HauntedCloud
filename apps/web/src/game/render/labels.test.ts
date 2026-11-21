import { describe, expect, it } from 'vitest';
import { houseInput } from '../testing/helpers';
import { buildMaze } from '../model/layout';
import { TILE_SIZE } from '../model/constants';
import type { Corridor, Link, Maze } from '../model/types';
import { boxesOverlap, corridorTags, fitText, layoutLabels, linkLabelItems, linkTipLines, type Box, type LabelItem } from './labels';

// A stand-in for Phaser's text measure: 8 px type, about 4.4 px per character.
const measure = (text: string) => ({ w: Math.ceil(text.length * 4.4) + 4, h: 10 });
const roomBoxes = (maze: Maze): Box[] => [...maze.rooms.values()].map((r) => ({ x: r.rect.c * TILE_SIZE, y: r.rect.r * TILE_SIZE, w: r.rect.w * TILE_SIZE, h: r.rect.h * TILE_SIZE }));

/** The same maze with every corridor carrying as many tags as it can (the busiest the screen gets). */
function busiest(maze: Maze): Maze {
  const choke = [...maze.corridors.values()].find((c) => c.choke !== null)?.choke ?? null;
  const dress = (c: Corridor | null): Corridor | null => (c === null ? null : { ...c, state: 'maybe', logged: false, choke });
  const corridors = new Map([...maze.corridors].map(([k, c]) => [k, dress(c) as Corridor]));
  const links: Link[] = maze.links.map((l) => ({ ...l, ab: dress(l.ab), ba: dress(l.ba) }));
  return { ...maze, corridors, links };
}

describe('fitText', () => {
  const fitsIn = (n: number) => (s: string) => s.length <= n;
  it('keeps a name that fits and never cuts one without an ellipsis', () => {
    expect(fitText('web', fitsIn(10))).toEqual({ text: 'web', truncated: false });
    const cut = fitText('aws_iam_role.some_very_long_role_name', fitsIn(12));
    expect(cut.truncated).toBe(true);
    expect(cut.text.endsWith('…')).toBe(true);
    expect(cut.text.length).toBeLessThanOrEqual(12);
    expect(cut.text.length).toBeGreaterThan(5);
  });
  it('is the longest prefix that fits, and still returns an ellipsis when almost nothing fits', () => {
    expect(fitText('abcdefghij', fitsIn(5)).text).toBe('abcd…');
    expect(fitText('abcdefghij', fitsIn(1)).text).toBe('…');
  });
});

describe('layoutLabels', () => {
  const item = (id: string, priority: number, x = 100, y = 100): LabelItem => ({ id, priority, anchor: { x, y }, w: 60, h: 10, text: id });
  it('stacks labels of one anchor instead of drawing them on top of each other', () => {
    const placements = layoutLabels([item('a', 3), item('b', 2), item('c', 1)], []);
    const boxes = placements.map((p) => p.box);
    expect(boxes.every((b) => b !== null)).toBe(true);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxesOverlap(boxes[i] as Box, boxes[j] as Box)).toBe(false);
  });
  it('puts the highest priority closest to the anchor, and hides what cannot fit', () => {
    const wall: Box[] = [{ x: 0, y: 0, w: 400, h: 400 }];
    expect(layoutLabels([item('a', 3)], wall)[0]?.box).toBeNull();
    const [high, low] = layoutLabels([item('low', 1), item('high', 9)], []).sort((x, y) => (x.id < y.id ? 1 : -1));
    const dist = (b: Box | null) => Math.abs((b as Box).y + 5 - 100);
    expect(dist(high?.box ?? null)).toBeLessThanOrEqual(dist(low?.box ?? null));
  });
  it('does not depend on the order of the items', () => {
    const items = [item('a', 3), item('b', 3), item('c', 1)];
    const forward = layoutLabels(items, []);
    const backward = layoutLabels([...items].reverse(), []);
    for (const p of forward) expect(backward.find((q) => q.id === p.id)?.box).toEqual(p.box);
  });
});

describe('no two labels overlap on the three houses', () => {
  for (const house of ['manor', 'asylum', 'possessed-lab'] as const) {
    for (const [name, make] of [['as it is', (m: Maze) => m], ['every corridor fully tagged', busiest]] as const) {
      it(`${house}, ${name}`, () => {
        const maze = make(buildMaze(houseInput(house)));
        const items = linkLabelItems(maze, () => true, measure);
        const obstacles = roomBoxes(maze);
        const placed = layoutLabels(items, obstacles).filter((p) => p.box !== null) as { id: string; box: Box }[];
        for (let i = 0; i < placed.length; i++) {
          for (const o of obstacles) expect(boxesOverlap((placed[i] as { box: Box }).box, o), `${(placed[i] as { id: string }).id} covers a room`).toBe(false);
          for (let j = i + 1; j < placed.length; j++) expect(boxesOverlap((placed[i] as { box: Box }).box, (placed[j] as { box: Box }).box), `${(placed[i] as { id: string }).id} / ${(placed[j] as { id: string }).id}`).toBe(false);
        }
        // Nothing is silently lost: a hidden label is still in its corridor's tip text.
        for (const link of maze.links) if (!link.route.tunnel) expect(linkTipLines(link).length).toBeGreaterThan(0);
        // Most labels find a place (the "+N" chip is for the rare crowded corner).
        expect(placed.length).toBeGreaterThanOrEqual(Math.floor(items.length * 0.7));
      });
    }
  }
  it('corridor tags are text, in priority order', () => {
    const maze = busiest(buildMaze(houseInput('asylum')));
    const c = [...maze.corridors.values()][0] as Corridor;
    const tags = corridorTags(c);
    expect(tags.map((t) => t.priority)).toEqual([...tags.map((t) => t.priority)].sort((a, b) => b - a));
    expect(tags.map((t) => t.text)).toEqual(expect.arrayContaining(['not logged']));
  });
});
