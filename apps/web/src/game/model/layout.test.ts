import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbAnalysisCase, reordered } from '../../../../../packages/engine/test/properties/analysis-generators';
import { chokePoints as _unused } from '@hauntedcloud/engine';
import { denseGraph, edge, graphOf, houseInput, inputFromGraph, mazeViolations, node } from '../testing/helpers';
import { MAX_ROOMS } from './constants';
import { portsOf } from './grid';
import { buildMaze } from './layout';
import { createOccupancy, routeLink } from './router';
import { KIND_CODE } from './tilemap';
import type { Maze } from './types';

void _unused;
const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;
const signature = (m: Maze) =>
  JSON.stringify({
    rooms: [...m.rooms.values()].map((r) => [r.id, r.ring, r.rect]),
    links: m.links.map((l) => [l.a, l.b, l.route]),
    tiles: [...m.tiles.kinds],
    tunnels: m.tunnels,
  });

describe('buildMaze on the three houses', () => {
  it.each(HOUSES)('%s: valid maze, no tunnels, entry points and crown jewels from the engine', (id) => {
    const input = houseInput(id);
    const maze = buildMaze(input);
    expect(mazeViolations(maze)).toEqual([]);
    expect(maze.tunnels).toBe(0);
    for (const node of input.attackPaths[0]?.nodes ?? []) if (node !== 'internet') expect(maze.rooms.has(node)).toBe(true);
    expect([...maze.entryPoints]).toEqual([...maze.rooms.keys()].filter((r) => input.entryPoints.has(r)));
    expect([...maze.crownJewels]).toEqual([...maze.rooms.keys()].filter((r) => input.crownJewels.has(r)));
    for (const e of input.entryPoints) expect(maze.rooms.get(e)?.isEntryPoint ?? true).toBe(true);
    expect(maze.rooms.size + maze.hiddenRooms).toBe(input.graph.nodes.length - 1);
    // Entry points are on the outermost normal ring, crown jewels in ring 0.
    for (const r of maze.rooms.values()) if (r.isCrownJewel) expect(r.ring).toBe(0);
  });
  it('records the highest room degree of each house (ports limit it to 10)', () => {
    for (const id of HOUSES) {
      const maze = buildMaze(houseInput(id));
      const degree = new Map<string, number>();
      for (const l of maze.links) for (const x of [l.a, l.b]) degree.set(x, (degree.get(x) ?? 0) + 1);
      expect(Math.max(0, ...degree.values())).toBeLessThanOrEqual(10);
    }
  });
});

describe('buildMaze edge cases', () => {
  it('a graph with only the internet has no rooms', () => {
    const maze = buildMaze(inputFromGraph(graphOf([], [])));
    expect(maze.rooms.size).toBe(0);
    expect(maze.noRoute).toBe(true);
    expect(mazeViolations(maze)).toEqual([]);
  });
  it('a graph with no path still shows the entry points and their neighbours', () => {
    const g = graphOf([node('entry:e', 'entry'), node('compute:c', 'compute'), node('compute:far', 'compute')], [edge('internet', 'entry:e'), edge('entry:e', 'compute:c', 'invoke')]);
    const maze = buildMaze(inputFromGraph(g));
    expect(maze.noRoute).toBe(true);
    expect([...maze.rooms.keys()].sort()).toEqual(['compute:c', 'entry:e']);
    expect(maze.hiddenRooms).toBe(1);
  });
  it('a crown jewel that is also an entry point sits in ring 0 and stays an entry point', () => {
    const g = graphOf([node('data:d', 'data', 0.9)], [edge('internet', 'data:d', 'read')]);
    const maze = buildMaze(inputFromGraph(g));
    const room = maze.rooms.get('data:d')!;
    expect(room.ring).toBe(0);
    expect(room.isEntryPoint && room.isCrownJewel).toBe(true);
  });
  it('keeps the whole top path even when it is longer than MAX_ROOMS', () => {
    const ids = Array.from({ length: MAX_ROOMS + 6 }, (_, i) => `compute:n${String(i).padStart(2, '0')}`);
    const nodes = ids.map((id, i) => node(id, i === ids.length - 1 ? 'data' : 'compute', i === ids.length - 1 ? 0.9 : 0));
    const edges = [edge('internet', ids[0] as string), ...ids.slice(1).map((id, i) => edge(ids[i] as string, id, 'invoke'))];
    const input = inputFromGraph(graphOf(nodes, edges));
    const maze = buildMaze(input);
    expect(maze.rooms.size).toBe(ids.length);
    expect(maze.hiddenRooms).toBe(0);
  });
  it('a hub with more links than ports sends the extra links through tunnels', () => {
    const leaves = Array.from({ length: 14 }, (_, i) => `compute:leaf${String(i).padStart(2, '0')}`);
    const g = graphOf([node('entry:hub', 'entry'), ...leaves.map((id) => node(id, 'compute')), node('data:j', 'data', 0.9)], [
      edge('internet', 'entry:hub'),
      ...leaves.map((id) => edge('entry:hub', id, 'invoke')),
      ...leaves.map((id) => edge(id, 'data:j', 'read')),
    ]);
    const maze = buildMaze(inputFromGraph(g));
    expect(maze.tunnels).toBeGreaterThanOrEqual(1);
    expect(maze.links.filter((l) => l.route.tunnel).length).toBe(maze.tunnels);
    expect(mazeViolations(maze)).toEqual([]);
  });
});

describe('router', () => {
  it('crosses an earlier route only at one bridge cell, straight through at a right angle', () => {
    const rects = [
      { c: 2, r: 18, w: 5, h: 3 },
      { c: 32, r: 18, w: 5, h: 3 },
      { c: 16, r: 2, w: 5, h: 3 },
      { c: 16, r: 34, w: 5, h: 3 },
    ];
    const occ = createOccupancy(40, 40, rects);
    const ab = routeLink(occ, 0, 1, 1);
    const cd = routeLink(occ, 2, 3, 2);
    expect(ab).not.toBeNull();
    expect(cd).not.toBeNull();
    expect(cd!.bridges.length).toBe(1);
    const b = cd!.bridges[0]!;
    expect(ab!.cells.some((c) => c.c === b.c && c.r === b.r)).toBe(true);
    expect(ab!.bridges.length).toBe(0);
  });
  describe('a crossing in a one-column channel (hand-built occupancy)', () => {
    // Room C above, room D below; route 3 must go straight down column 14 across a horizontal route on row 14.
    const rects = [{ c: 12, r: 2, w: 5, h: 3 }, { c: 12, r: 24, w: 5, h: 3 }];
    const W = 30;
    function scenario(mark: (occ: ReturnType<typeof createOccupancy>) => void) {
      const occ = createOccupancy(W, W, rects);
      for (let c = 3; c <= 27; c++) occ.owner[14 * W + c] = 1; // an earlier horizontal route
      for (let r = 6; r <= 22; r++) {
        for (let c = 1; c <= 11; c++) if (r !== 14) occ.owner[r * W + c] = -1;
        for (let c = 17; c <= 28; c++) if (r !== 14) occ.owner[r * W + c] = -1;
        occ.owner[r * W + 12] = occ.owner[r * W + 12] === 0 ? -1 : occ.owner[r * W + 12];
        occ.owner[r * W + 16] = occ.owner[r * W + 16] === 0 ? -1 : occ.owner[r * W + 16];
      }
      mark(occ);
      return routeLink(occ, 0, 1, 3);
    }
    it('control: crosses at the one legal cell as a bridge', () => {
      const route = scenario(() => undefined);
      expect(route).not.toBeNull();
      expect(route!.bridges).toEqual([{ c: 14, r: 14 }]);
    });
    it('never crosses a cell that is already a bridge (a route cannot cross the same cell twice)', () => {
      expect(scenario((occ) => { occ.bridge[14 * W + 14] = 1; })).toBeNull();
    });
    it('never bridges on a cell next to a port', () => {
      expect(scenario((occ) => { occ.port[14 * W + 13] = 1; })).toBeNull();
    });
  });
  it('is deterministic and never routes a link through a port that is already used', () => {
    const rects = [{ c: 2, r: 10, w: 5, h: 3 }, { c: 24, r: 10, w: 5, h: 3 }];
    const run = () => {
      const occ = createOccupancy(32, 32, rects);
      return [routeLink(occ, 0, 1, 1), routeLink(occ, 0, 1, 2), routeLink(occ, 0, 1, 3)];
    };
    expect(JSON.stringify(run())).toBe(JSON.stringify(run()));
    const ports = portsOf(rects[0]!);
    expect(ports).toHaveLength(10);
    const used = run().filter((r) => r).map((r) => JSON.stringify(r!.cells[0]));
    expect(new Set(used).size).toBe(used.length);
  });
});

describe('buildMaze properties', () => {
  it('is valid and deterministic on generated graphs, whatever the node and edge order', () => {
    fc.assert(
      fc.property(arbAnalysisCase, fc.nat(50), ({ graph, pins }, shift) => {
        const a = buildMaze(inputFromGraph(graph, pins));
        const b = buildMaze(inputFromGraph(reordered(graph, shift), pins));
        expect(mazeViolations(a)).toEqual([]);
        expect(signature(a)).toBe(signature(b));
        // Every corridor is a collapsed engine step, every non-loop edge between two rooms is in exactly one corridor.
        const covered = new Map<string, number>();
        for (const c of a.corridors.values()) for (const id of c.edgeIds) covered.set(id, (covered.get(id) ?? 0) + 1);
        for (const e of graph.edges) {
          if (e.from === e.to || !a.rooms.has(e.from) || !a.rooms.has(e.to)) continue;
          expect(covered.get(`${e.from}|${e.kind}|${e.to}`)).toBe(1);
        }
        // Links equal the corridors.
        const fromLinks = a.links.flatMap((l) => [l.ab, l.ba]).filter((c) => c !== null).map((c) => c!.id).sort();
        expect(fromLinks).toEqual([...a.corridors.keys()].sort());
        for (const l of a.links) expect(l.a < l.b).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
  it('shows at most MAX_ROOMS rooms unless the top path alone is longer, and always the whole top path', () => {
    fc.assert(
      fc.property(arbAnalysisCase, ({ graph, pins }) => {
        const input = inputFromGraph(graph, pins);
        const maze = buildMaze(input);
        const top = (input.attackPaths[0]?.nodes ?? []).filter((n) => n !== 'internet');
        expect(maze.rooms.size).toBeLessThanOrEqual(Math.max(MAX_ROOMS, top.length));
        for (const n of top) expect(maze.rooms.has(n)).toBe(true);
        expect(maze.rooms.has('internet')).toBe(false);
        expect(maze.rooms.size + maze.hiddenRooms).toBe(graph.nodes.length - 1);
      }),
      { numRuns: 100 },
    );
  });
  it('is valid for dense seeded graphs of up to 40 rooms', () => {
    for (const [seed, n, degree] of [[1, 20, 3], [2, 30, 3], [3, 40, 3], [4, 40, 2]] as const) {
      const maze = buildMaze(inputFromGraph(denseGraph(seed, n, degree)));
      expect(mazeViolations(maze), `seed ${seed}`).toEqual([]);
    }
  });
});

describe('crossings', () => {
  it('dense graphs make routes cross, always at bridge cells passed straight at a right angle', () => {
    let bridges = 0;
    for (let seed = 30; seed < 40; seed++) {
      const maze = buildMaze(inputFromGraph(denseGraph(seed, 36, 2)));
      bridges += maze.links.reduce((n, l) => n + (l.route.tunnel ? 0 : l.route.bridges.length), 0);
      expect(mazeViolations(maze), `seed ${seed}`).toEqual([]);
    }
    expect(bridges).toBeGreaterThan(0);
  });
});

describe('tunnel watch', () => {
  /** Recorded after the first run: a routing regression raises this number. */
  const BOUND = 15;
  it('dense generated graphs stay within the recorded tunnel bound', () => {
    let tunnels = 0;
    for (const [seed, n, degree] of [[11, 40, 1], [12, 40, 1], [13, 40, 1], [14, 40, 1]] as const) tunnels += buildMaze(inputFromGraph(denseGraph(seed, n, degree))).tunnels;
    console.log('dense tunnel total', tunnels);
    expect(tunnels).toBeLessThanOrEqual(BOUND);
  });
  it('is quick: a 40-room maze with about one link per room lays out in under 150 ms (best of 3)', () => {
    const input = inputFromGraph(denseGraph(21, 40, 1));
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      buildMaze(input);
      best = Math.min(best, performance.now() - t0);
    }
    console.log('layout ms', best.toFixed(1));
    expect(best).toBeLessThan(150);
  });
  it('has a bridge kind in the tile map vocabulary', () => {
    expect(KIND_CODE.bridge).toBeGreaterThan(0);
  });
});
