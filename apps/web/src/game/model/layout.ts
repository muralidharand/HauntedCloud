/**
 * buildMaze: visible set, square rings sized from the maze, room rectangles, corridor routes, cropped tile map.
 * Integer arithmetic only; no randomness. See game-design.md, "Maze game values" (Tile grid).
 */
import { compareStrings, IAM_ADMIN_EQUIVALENT, type EntryPoint } from '@hauntedcloud/engine';
import { MARGIN, MIN_RING_GAP, MIN_ROOM_GAP, ROOM_W, SANCTUM_HALF } from './constants';
import { corridorsFor, pairsOf } from './corridors';
import { centreOf, perimeterCell, rectAround, rectGap } from './grid';
import { fnv1a32 } from './hash';
import { createOccupancy, routeLink } from './router';
import { decoysFor, replayFor } from './decoys';
import { tileMapFor } from './tilemap';
import type { Cell, Corridor, Link, Maze, MazeInput, Rect, Room } from './types';
import { chooseVisibleSet } from './visible-set';

/** Padding of the working grid used for routing, before it is cropped. Not visible in the result. */
const WORK_PAD = 4;
const MAX_FIT_ITERATIONS = 400;
const MAX_ROUTE_GROWTH = 12;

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

  const cap = (h: number): number => Math.floor((8 * h) / (ROOM_W + MIN_ROOM_GAP));

  function place(extra: number[]): Placement {
    const h: number[] = [];
    const n0 = members[0]!.length;
    let h0 = n0 <= 1 ? 0 : SANCTUM_HALF + (extra[0] as number);
    while (n0 > 1 && cap(h0) < n0) h0++;
    h.push(h0);
    for (let k = 1; k <= maxRing; k++) {
      let v = (h[k - 1] as number) + MIN_RING_GAP + (extra[k] as number);
      while (cap(v) < members[k]!.length) v++;
      h.push(v);
    }
    const hMax = Math.max(0, ...h.filter((_, k) => members[k]!.length > 0));
    const half = hMax + Math.floor(ROOM_W / 2) + 1 + WORK_PAD;
    const cx = half;
    const cy = half;
    const rects = new Map<string, Rect>();
    const placed: Rect[] = [];
    const permille = new Map<string, number>();
    for (let k = maxRing; k >= 0; k--) {
      const group = members[k] as string[];
      if (group.length === 0) continue;
      if (k === 0 && group.length === 1) {
        const centre = rectAround({ c: cx, r: cy });
        rects.set(group[0] as string, centre);
        placed.push(centre);
        permille.set(group[0] as string, 0);
        continue;
      }
      const hk = h[k] as number;
      const P = 8 * hk;
      const keyOf = (id: string): number => {
        const placed = (neighbours.get(id) ?? []).filter((n) => permille.has(n)).map((n) => permille.get(n) as number).sort((a, b) => a - b);
        return placed.length > 0 ? (placed[(placed.length - 1) >> 1] as number) : fnv1a32(`${seed}|${id}`) % 1000;
      };
      // Rooms of one ring are spread evenly along its outline, ordered by where their neighbours in the outer rings sit.
      // Each ring starts a quarter turn further round than the one outside it (at the middle of a side), so linked rooms
      // of neighbouring rings stand on different sides and the rings can stay close together.
      const sorted = [...group].sort((a, b) => keyOf(a) - keyOf(b) || fnv1a32(`${seed}|${a}`) - fnv1a32(`${seed}|${b}`) || compareStrings(a, b));
      const start = (Math.floor((k * P) / 4) + Math.floor(P / 8)) % P;
      sorted.forEach((id, i) => {
        const want = (start + Math.floor((i * P) / sorted.length)) % P;
        // Slide along the outline (0, +1, -1, +2, -2, ...) to the nearest spot that keeps MIN_ROOM_GAP from every room placed so far.
        let t = want;
        let rect = rectAround(perimeterCell(cx, cy, hk, t));
        for (let d = 0; d <= P / 2; d++) {
          let found = false;
          for (const sign of d === 0 ? [1] : [1, -1]) {
            const tt = (((want + sign * d) % P) + P) % P;
            const candidate = rectAround(perimeterCell(cx, cy, hk, tt));
            if (placed.every((other) => rectGap(candidate, other) >= MIN_ROOM_GAP)) {
              t = tt;
              rect = candidate;
              found = true;
              break;
            }
          }
          if (found) break;
        }
        rects.set(id, rect);
        placed.push(rect);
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
  const index = new Map(ids.map((id, i) => [id, i]));
  /**
   * One layout attempt: place the rings with the given growth, fix room overlaps by growing rings, then route every link.
   * `failed` lists the links that found no route, in routing order.
   */
  function attempt(extra: number[]) {
    let placement = place(extra);
    for (let i = 0; i < MAX_FIT_ITERATIONS; i++) {
      const k = violation(placement);
      if (k < 0) break;
      extra[k] = (extra[k] as number) + 1;
      placement = place(extra);
    }
    const workRects = ids.map((id) => placement.rects.get(id) as Rect);
    const workCentre = (id: string): Cell => centreOf(placement.rects.get(id) as Rect);
    const order = pairs
      .map((p) => ({ p, d: Math.abs(workCentre(p.a).c - workCentre(p.b).c) + Math.abs(workCentre(p.a).r - workCentre(p.b).r) }))
      .sort((x, y) => x.d - y.d || compareStrings(x.p.a, y.p.a) || compareStrings(x.p.b, y.p.b));
    const occ = createOccupancy(2 * placement.half + 1, 2 * placement.half + 1, workRects);
    const routes = new Map<string, Link['route']>();
    const failed: { a: string; b: string }[] = [];
    order.forEach(({ p }, n) => {
      const route = routeLink(occ, index.get(p.a) as number, index.get(p.b) as number, n + 1);
      if (route === null) {
        failed.push({ a: p.a, b: p.b });
        routes.set(`${p.a}\n${p.b}`, { tunnel: true, from: workCentre(p.a), to: workCentre(p.b) });
      } else routes.set(`${p.a}\n${p.b}`, route);
    });
    return { placement, workRects, routes, failed, extra: [...extra] };
  }
  // Start as tight as the rules allow, then grow the outer ring of every link that found no route (a bounded, deterministic loop).
  let growth = Array.from({ length: maxRing + 1 }, () => 0);
  let best = attempt([...growth]);
  for (let i = 0; i < MAX_ROUTE_GROWTH && best.failed.length > 0; i++) {
    growth = best.extra.map((v) => v);
    for (const f of best.failed) {
      const k = Math.max(ringOf.get(f.a) as number, ringOf.get(f.b) as number);
      growth[k] = (growth[k] as number) + 1;
    }
    const next = attempt([...growth]);
    // Keep growing only while it helps: stop at the first round that does not reduce the number of unrouted links.
    if (next.failed.length >= best.failed.length) break;
    best = next;
  }
  const { placement, workRects, routes } = best;
  const tunnels = best.failed.length;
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
  const decoys = decoysFor(input.decoys ?? [], input.graph, rooms);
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
    replay: replayFor(top, input.attackPaths, decoys),
    topDetection: top === null ? null : (input.detection.paths.find((p) => p.id === top.id) ?? null),
    riskScore: top === null ? null : top.risk.score,
    phase: 'before',
    noRoute: top === null,
    entryPointInfo: entryInfo,
    width,
    height,
    maxRing,
    decoys,
  };
}
