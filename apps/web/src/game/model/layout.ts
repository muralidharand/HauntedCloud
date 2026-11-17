/** buildMaze: visible set, square rings, room rectangles, corridor routes, tile map. Integer arithmetic only. */
import { compareStrings, IAM_ADMIN_EQUIVALENT, type EntryPoint } from '@hauntedcloud/engine';
import { MARGIN, MIN_ROOM_GAP, RING_GAP, ROOM_H, ROOM_W, SANCTUM_HALF } from './constants';
import { corridorsFor, pairsOf } from './corridors';
import { centreOf, perimeterCell, rectAround, rectGap } from './grid';
import { fnv1a32 } from './hash';
import { createOccupancy, routeLink } from './router';
import { tileMapFor } from './tilemap';
import type { Cell, Corridor, Link, Maze, MazeInput, Rect, Room } from './types';
import { chooseVisibleSet } from './visible-set';

const MAX_SLACK = 12;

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

  let placement: Placement | null = null;
  let size = 0;
  for (let slack = 0; slack <= MAX_SLACK; slack++) {
    placement = place(slack);
    if (placement.rects.size === 0 || separated([...placement.rects.values()])) break;
  }
  const finalPlacement = placement as Placement;
  size = 2 * finalPlacement.half + 1;

  function place(slack: number): Placement {
    const cap = (h: number): number => Math.floor((8 * h) / (ROOM_W + MIN_ROOM_GAP + slack));
    const h: number[] = [];
    for (let k = 0; k <= maxRing; k++) {
      const n = members[k]!.length;
      let v = k === 0 ? SANCTUM_HALF : (h[k - 1] as number) + ROOM_H + RING_GAP;
      if (n > 1 || k > 0) while (cap(v) < n) v++;
      h.push(v);
    }
    const hMax = Math.max(...h.filter((_, k) => members[k]!.length > 0), SANCTUM_HALF);
    const half = hMax + Math.floor(ROOM_W / 2) + 1 + MARGIN;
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
      const start = fnv1a32(`${seed}|ring|${k}`) % P;
      sorted.forEach((id, i) => {
        const t = (start + Math.floor((i * P) / sorted.length)) % P;
        rects.set(id, rectAround(perimeterCell(cx, cy, hk, t)));
        permille.set(id, Math.floor((1000 * t) / P));
      });
    }
    return { rects, half };
  }
  function separated(rects: Rect[]): boolean {
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (rectGap(rects[i] as Rect, rects[j] as Rect) < MIN_ROOM_GAP) return false;
    return true;
  }

  // Rooms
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
      rect: finalPlacement.rects.get(id) as Rect,
      state: 'normal',
    });
  }

  // Routes: shortest links first.
  const roomList = ids.map((id) => (rooms.get(id) as Room).rect);
  const index = new Map(ids.map((id, i) => [id, i]));
  const centre = (id: string): Cell => centreOf((rooms.get(id) as Room).rect);
  const order = pairs
    .map((p) => ({ p, d: Math.abs(centre(p.a).c - centre(p.b).c) + Math.abs(centre(p.a).r - centre(p.b).r) }))
    .sort((x, y) => x.d - y.d || compareStrings(x.p.a, y.p.a) || compareStrings(x.p.b, y.p.b));
  const occ = createOccupancy(size, roomList);
  let tunnels = 0;
  const routes = new Map<string, Link['route']>();
  order.forEach(({ p }, n) => {
    const route = routeLink(occ, index.get(p.a) as number, index.get(p.b) as number, n + 1);
    if (route === null) {
      tunnels += 1;
      routes.set(`${p.a}\n${p.b}`, { tunnel: true, from: centre(p.a), to: centre(p.b) });
    } else routes.set(`${p.a}\n${p.b}`, route);
  });
  const links: Link[] = pairs.map((p) => ({ a: p.a, b: p.b, ab: p.ab, ba: p.ba, route: routes.get(`${p.a}\n${p.b}`) as Link['route'] }));

  const top = input.attackPaths[0] ?? null;
  const entryInfo = new Map<string, EntryPoint>(input.entryPointInfo.map((e) => [e.node, e]));
  const corridorMap = new Map<string, Corridor>(corridors.map((c) => [c.id, c]));
  return {
    seed,
    rooms,
    corridors: corridorMap,
    links,
    tiles: tileMapFor(size, roomList, links),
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
    size,
    maxRing,
  };
}
