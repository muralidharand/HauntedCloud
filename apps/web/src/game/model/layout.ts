/**
 * buildMaze: visible set, square rings sized from the maze, room rectangles, corridor routes, cropped tile map.
 * Integer arithmetic only; no randomness. See game-design.md, "Maze game values" (Tile grid).
 */
import { compareStrings, IAM_ADMIN_EQUIVALENT, type EntryPoint } from '@hauntedcloud/engine';
import { MARGIN, MIN_RING_GAP, MIN_ROOM_GAP, RING_GAP, ROOM_H, ROOM_W, SANCTUM_HALF } from './constants';
import { corridorsFor, pairsOf } from './corridors';
import { centreOf, perimeterCell, rectAround, rectGap } from './grid';
import { fnv1a32 } from './hash';
import { createOccupancy, routeLink } from './router';
import { tileMapFor } from './tilemap';
import type { Cell, Corridor, Link, Maze, MazeInput, Rect, Room } from './types';
import { chooseVisibleSet } from './visible-set';

/** Padding of the working grid used for routing, before it is cropped. Not visible in the result. */
const WORK_PAD = 4;
const MAX_FIT_ITERATIONS = 400;

interface Placement {
  rects: Map<string, Rect>;
  half: number;
}

export function buildMaze(input: MazeInput): Maze {
  const visible = chooseVisibleSet(input);
  const ids = [...visible.nodes].sort(compareStrings);
  const idSet = new Set(ids);
  const seed = fnv1a32(ids.join('\n'));
  const nodes = new Map(input.graph.nodes.map((n) => [n.id, n]));
  const corridors = corridorsFor(input, idSet);
  const pairs = pairsOf(corridors);
  const neighbours = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const p of pairs) {
    neighbours.get(p.a)?.push(p.b);
    neighbours.get(p.b)?.push(p.a);
  }

  // Rings: crown jewels in ring 0, then hop groups from the inside (largest hop) to the outside (hop 1), then "unreachable".
  const hopOf = (id: string): number | null => input.hops.get(id) ?? null;
  const hops = [...new Set(ids.filter((id) => !input.crownJewels.has(id)).map(hopOf).filter((h): h is number => h !== null))].sort((a, b) => a - b);
  const ringOf = new Map<string, number>();
  for (const id of ids) {
    if (input.crownJewels.has(id)) ringOf.set(id, 0);
    else {
      const h = hopOf(id);
      ringOf.set(id, h === null ? hops.length + 1 : hops.length - hops.indexOf(h));
    }
  }
  const maxRing = Math.max(0, ...ringOf.values());
  const members: string[][] = Array.from({ length: maxRing + 1 }, () => []);
  for (const id of ids) members[ringOf.get(id) as number]!.push(id);

  // Gap of ring k: sized from the links that cross between the rings inside it and the rings from k outward.
  const gapOf = (k: number): number => {
    const lanes = pairs.filter((p) => (ringOf.get(p.a) as number) >= k !== (ringOf.get(p.b) as number) >= k).length;
    return Math.min(RING_GAP, Math.max(MIN_RING_GAP, 2 * lanes + 1));
  };
  const cap = (h: number): number => Math.floor((8 * h) / (ROOM_W + MIN_ROOM_GAP));

  function place(extra: number[]): Placement {
    const h: number[] = [];
    const n0 = members[0]!.length;
    let h0 = n0 <= 1 ? 0 : SANCTUM_HALF + (extra[0] as number);
    while (n0 > 1 && cap(h0) < n0) h0++;
    h.push(h0);
    for (let k = 1; k <= maxRing; k++) {
      let v = (h[k - 1] as number) + ROOM_H + gapOf(k) + (extra[k] as number);
      while (cap(v) < members[k]!.length) v++;
      h.push(v);
    }
    const hMax = Math.max(0, ...h.filter((_, k) => members[k]!.length > 0));
    const half = hMax + Math.floor(ROOM_W / 2) + 1 + WORK_PAD;
    const cx = half;
    const cy = half;
    const rects = new Map<string, Rect>();
    const permille = new Map<string, number>();
    for (let k = maxRing; k >= 0; k--) {
      const group = members[k] as string[];
      if (group.length === 0) continue;
      if (k === 0 && group.length === 1) {
        rects.set(group[0] as string, rectAround({ c: cx, r: cy }));
        permille.set(group[0] as string, 0);
        continue;
      }
      const hk = h[k] as number;
      const P = 8 * hk;
      const keyOf = (id: string): number => {
        const placed = (neighbours.get(id) ?? []).filter((n) => permille.has(n)).map((n) => permille.get(n) as number).sort((a, b) => a - b);
        return placed.length > 0 ? (placed[(placed.length - 1) >> 1] as number) : fnv1a32(`${seed}|${id}`) % 1000;
      };
      const sorted = [...group].sort((a, b) => keyOf(a) - keyOf(b) || fnv1a32(`${seed}|${a}`) - fnv1a32(`${seed}|${b}`) || compareStrings(a, b));
      // Line the first room up with its neighbours in the outer rings, so linked rooms sit on one radial line; else seeded.
      const lead = sorted[0] as string;
      const aligned = (neighbours.get(lead) ?? []).some((n) => permille.has(n));
      const start = aligned ? Math.floor((keyOf(lead) * P) / 1000) % P : fnv1a32(`${seed}|ring|${k}`) % P;
      sorted.forEach((id, i) => {
        const t = (start + Math.floor((i * P) / sorted.length)) % P;
        rects.set(id, rectAround(perimeterCell(cx, cy, hk, t)));
        permille.set(id, Math.floor((1000 * t) / P));
      });
    }
    return { rects, half };
  }
  /** The ring to grow: the outer ring of the first pair of rooms that are closer than MIN_ROOM_GAP, or -1. */
  function violation(p: Placement): number {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        if (rectGap(p.rects.get(ids[i] as string) as Rect, p.rects.get(ids[j] as string) as Rect) < MIN_ROOM_GAP) {
          return Math.max(ringOf.get(ids[i] as string) as number, ringOf.get(ids[j] as string) as number);
        }
      }
    }
    return -1;
  }
  const extra = Array.from({ length: maxRing + 1 }, () => 0);
  let placement = place(extra);
  for (let i = 0; i < MAX_FIT_ITERATIONS; i++) {
    const k = violation(placement);
    if (k < 0) break;
    extra[k] = (extra[k] as number) + 1;
    placement = place(extra);
  }
  const workSize = 2 * placement.half + 1;

  // Route on the working grid, shortest links first.
  const workRects = ids.map((id) => placement.rects.get(id) as Rect);
  const index = new Map(ids.map((id, i) => [id, i]));
  const workCentre = (id: string): Cell => centreOf(placement.rects.get(id) as Rect);
  const order = pairs
    .map((p) => ({ p, d: Math.abs(workCentre(p.a).c - workCentre(p.b).c) + Math.abs(workCentre(p.a).r - workCentre(p.b).r) }))
    .sort((x, y) => x.d - y.d || compareStrings(x.p.a, y.p.a) || compareStrings(x.p.b, y.p.b));
  const occ = createOccupancy(workSize, workSize, workRects);
  const routes = new Map<string, Link['route']>();
  let tunnels = 0;
  order.forEach(({ p }, n) => {
    const route = routeLink(occ, index.get(p.a) as number, index.get(p.b) as number, n + 1);
    if (route === null) {
      tunnels += 1;
      routes.set(`${p.a}\n${p.b}`, { tunnel: true, from: workCentre(p.a), to: workCentre(p.b) });
    } else routes.set(`${p.a}\n${p.b}`, route);
  });

  // Crop to the used area plus MARGIN. Only a shift of every coordinate.
  let minC = Infinity;
  let minR = Infinity;
  let maxC = -Infinity;
  let maxR = -Infinity;
  const grow = (c: number, r: number): void => {
    minC = Math.min(minC, c);
    maxC = Math.max(maxC, c);
    minR = Math.min(minR, r);
    maxR = Math.max(maxR, r);
  };
  for (const rect of workRects) {
    grow(rect.c, rect.r);
    grow(rect.c + rect.w - 1, rect.r + rect.h - 1);
  }
  for (const route of routes.values()) if (!route.tunnel) for (const cell of route.cells) grow(cell.c, cell.r);
  const empty = ids.length === 0;
  const dc = empty ? 0 : MARGIN - minC;
  const dr = empty ? 0 : MARGIN - minR;
  const width = empty ? 1 : maxC - minC + 1 + 2 * MARGIN;
  const height = empty ? 1 : maxR - minR + 1 + 2 * MARGIN;
  const shift = (cell: Cell): Cell => ({ c: cell.c + dc, r: cell.r + dr });
  const shiftRect = (rect: Rect): Rect => ({ ...rect, c: rect.c + dc, r: rect.r + dr });

  const rooms = new Map<string, Room>();
  for (const id of ids) {
    const node = nodes.get(id)!;
    rooms.set(id, {
      id,
      name: node.name,
      type: node.type,
      ring: ringOf.get(id) as number,
      hop: hopOf(id),
      isEntryPoint: input.entryPoints.has(id),
      isCrownJewel: input.crownJewels.has(id),
      isAdminEquivalent: node.findings.includes(IAM_ADMIN_EQUIVALENT),
      rect: shiftRect(placement.rects.get(id) as Rect),
      state: 'normal',
    });
  }
  const links: Link[] = pairs.map((p) => {
    const route = routes.get(`${p.a}\n${p.b}`) as Link['route'];
    const shifted: Link['route'] = route.tunnel
      ? { tunnel: true, from: shift(route.from), to: shift(route.to) }
      : { ...route, cells: route.cells.map(shift), bridges: route.bridges.map(shift) };
    return { a: p.a, b: p.b, ab: p.ab, ba: p.ba, route: shifted };
  });
  const roomRects = ids.map((id) => (rooms.get(id) as Room).rect);

  const top = input.attackPaths[0] ?? null;
  const entryInfo = new Map<string, EntryPoint>(input.entryPointInfo.map((e) => [e.node, e]));
  const corridorMap = new Map<string, Corridor>(corridors.map((c) => [c.id, c]));
  return {
    seed,
    rooms,
    corridors: corridorMap,
    links,
    tiles: tileMapFor(width, height, roomRects, links),
    tunnels,
    entryPoints: ids.filter((id) => input.entryPoints.has(id)),
    crownJewels: ids.filter((id) => input.crownJewels.has(id)),
    hiddenRooms: visible.hiddenCount,
    hiddenBridges: input.chokePoints.edges.filter((c) => !idSet.has(c.from) || !idSet.has(c.to)).length,
    par: top === null ? null : top.totalWeight,
    topPath: top,
    riskScore: top === null ? null : top.risk.score,
    phase: 'before',
    noRoute: top === null,
    entryPointInfo: entryInfo,
    width,
    height,
    maxRing,
  };
}
