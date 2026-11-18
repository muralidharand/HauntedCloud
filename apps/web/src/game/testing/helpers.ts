/** Test support: maze inputs from the built-in houses and from generated graphs. Not shipped code. */
import {
  analyzeAttackPaths,
  chokePoints,
  hopDistances,
  listCrownJewels,
  listEntryPoints,
  GRAPH_VERSION,
  type Edge,
  type EdgeKind,
  type Node,
  type NodeType,
  type SecurityGraph,
} from '@hauntedcloud/engine';
import { findHouse, type HouseId } from '../../analyst/houses';
import { loadPlan, type ScanSession } from '../../analyst/load';
import { MIN_ROOM_GAP } from '../model/constants';
import { portsOf, rectGap } from '../model/grid';
import { KIND_CODE } from '../model/tilemap';
import type { Cell, Link, Maze, MazeInput, Room, Route } from '../model/types';
import { inputFromSession } from '../model/engine-input';

export function houseSession(id: HouseId): ScanSession {
  const house = findHouse(id);
  if (!house) throw new Error(`no house ${id}`);
  const outcome = loadPlan(house.id, house.plan, { requiredAccess: house.requiredAccess, sourceFiles: [{ name: `${house.id}/main.tf`, text: house.tf }] });
  if (!outcome.ok) throw new Error(`house ${id} failed to load`);
  return outcome.session;
}
export const houseInput = (id: HouseId): MazeInput => inputFromSession(houseSession(id));

/** MazeInput for a plain graph: the engine's own analysis functions, no parser. */
export function inputFromGraph(graph: SecurityGraph, pins: readonly string[] = []): MazeInput {
  const analysis = analyzeAttackPaths(graph, pins, { kPathsPerJewel: 5 });
  return {
    graph,
    attackPaths: analysis.attackPaths,
    chokePoints: chokePoints(graph, analysis.attackPaths),
    entryPointInfo: analysis.entryPoints,
    entryPoints: new Set(listEntryPoints(graph)),
    crownJewels: new Set(listCrownJewels(graph, pins)),
    hops: hopDistances(graph),
    detection: { edges: [], paths: [] },
  };
}

export const node = (id: string, type: NodeType, sensitivity = 0, findings: string[] = []): Node => ({
  id, type, subtype: 'test', name: id, source: { file: 't.tf', line: 1 }, tags: {}, exposure: 0, sensitivity, findings,
});
export const edge = (from: string, to: string, kind: EdgeKind = 'network', weight = 2, confidence: 'certain' | 'conditional' = 'certain'): Edge => ({
  from, to, kind, technique: 'T1190', weight, confidence, evidence: { file: 't.tf', line: 1, statement: `${from} ${kind} ${to}` }, logged: null,
});
export const graphOf = (nodes: Node[], edges: Edge[]): SecurityGraph => ({ version: GRAPH_VERSION, nodes: [node('internet', 'internet'), ...nodes], edges });

/** Deterministic pseudo-random generator (mulberry32) so dense test graphs are the same on every run. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seeded dense graph: `n` nodes in a few hop layers, about `degree` edges per node, the last layer being crown jewels. */
export function denseGraph(seed: number, n: number, degree: number): SecurityGraph {
  const rnd = seeded(seed);
  const layers = 4;
  const per = Math.max(1, Math.floor(n / layers));
  const ids: string[] = [];
  const nodes: Node[] = [];
  for (let i = 0; i < n; i++) {
    const layer = Math.min(layers - 1, Math.floor(i / per));
    const type: NodeType = layer === 0 ? 'entry' : layer === layers - 1 ? 'data' : i % 2 === 0 ? 'compute' : 'identity';
    const id = `${type}:d${i}`;
    ids.push(id);
    nodes.push(node(id, type, layer === layers - 1 ? 0.9 : 0));
  }
  const edges: Edge[] = [];
  const seen = new Set<string>();
  const add = (from: string, to: string, kind: EdgeKind): void => {
    const key = `${from}>${to}>${kind}`;
    if (from === to || seen.has(key)) return;
    seen.add(key);
    edges.push(edge(from, to, kind, 1 + Math.floor(rnd() * 6)));
  };
  for (let i = 0; i < Math.min(per, n); i++) add('internet', ids[i] as string, 'network');
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < degree; k++) {
      const layer = Math.min(layers - 1, Math.floor(i / per));
      const lo = Math.min(n - 1, layer * per);
      const hi = Math.min(n - 1, (layer + 2) * per - 1);
      const j = lo + Math.floor(rnd() * (hi - lo + 1));
      add(ids[i] as string, ids[j] as string, rnd() < 0.3 ? 'read' : 'invoke');
    }
  }
  return { version: GRAPH_VERSION, nodes: [node('internet', 'internet'), ...nodes], edges };
}

/** Structural checks of a maze (Requirement 2): returns a list of violations, empty when the maze is valid. */
export function mazeViolations(maze: Maze): string[] {
  const out: string[] = [];
  const width = maze.width;
  const height = maze.height;
  const rooms = [...maze.rooms.values()];
  const inRoom = new Set<number>();
  for (const room of rooms) {
    const { c, r, w, h } = room.rect;
    if (c < 0 || r < 0 || c + w > width || r + h > height) out.push(`room ${room.id} outside the grid`);
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) inRoom.add(y * width + x);
  }
  for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) {
    if (rectGap((rooms[i] as Room).rect, (rooms[j] as Room).rect) < MIN_ROOM_GAP) out.push(`rooms ${(rooms[i] as Room).id} and ${(rooms[j] as Room).id} too close`);
  }
  const cellLinks = new Map<number, number[]>();
  const usedPorts = new Set<number>();
  maze.links.forEach((link, li) => {
    const pair = `${link.a}|${link.b}`;
    if (link.route.tunnel) return;
    const cells = link.route.cells;
    const ra = maze.rooms.get(link.a) as Room;
    const rb = maze.rooms.get(link.b) as Room;
    const first = cells[0] as Cell;
    const last = cells[cells.length - 1] as Cell;
    if (!portsOf(ra.rect).some((p) => p.cell.c === first.c && p.cell.r === first.r)) out.push(`${pair}: route does not start at a port of a`);
    if (!portsOf(rb.rect).some((p) => p.cell.c === last.c && p.cell.r === last.r)) out.push(`${pair}: route does not end at a port of b`);
    for (const p of [first, last]) {
      const k = p.r * width + p.c;
      if (usedPorts.has(k)) out.push(`${pair}: port used twice`);
      usedPorts.add(k);
    }
    // A route never visits the same cell twice (no self-intersection).
    if (new Set(cells.map((x) => x.r * width + x.c)).size !== cells.length) out.push(`${pair}: route crosses itself`);
    cells.forEach((cell, i) => {
      const k = cell.r * width + cell.c;
      if (cell.c < 0 || cell.r < 0 || cell.c >= width || cell.r >= height) out.push(`${pair}: cell outside the grid`);
      if (inRoom.has(k)) out.push(`${pair}: route passes through a room`);
      if (i > 0) {
        const prev = cells[i - 1] as Cell;
        if (Math.abs(prev.c - cell.c) + Math.abs(prev.r - cell.r) !== 1) out.push(`${pair}: route not 4-connected`);
      }
      cellLinks.set(k, [...(cellLinks.get(k) ?? []), li]);
    });
  });
  for (const [k, list] of cellLinks) {
    if (list.length === 1) continue;
    const c = k % width;
    const r = (k - c) / width;
    if (list.length > 2) out.push(`cell ${c},${r} shared by ${list.length} routes`);
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      if (rooms.some((room) => portsOf(room.rect).some((p) => p.cell.c === c + dc && p.cell.r === r + dr))) out.push(`bridge ${c},${r} is next to a port`);
    }
    const flagged = list.filter((li) => ((maze.links[li] as Link).route as Route).bridges.some((b) => b.c === c && b.r === r));
    if (flagged.length !== 1) out.push(`cell ${c},${r} shared without exactly one bridge flag`);
    // Both routes must run straight through the cell, at a right angle.
    const dirs = list.map((li) => {
      const cells = ((maze.links[li] as Link).route as Route).cells;
      const i = cells.findIndex((x) => x.c === c && x.r === r);
      const a = cells[i - 1];
      const b = cells[i + 1];
      if (a === undefined || b === undefined) return 'end';
      if (a.c === b.c) return 'v';
      if (a.r === b.r) return 'h';
      return 'turn';
    });
    if (!((dirs[0] === 'v' && dirs[1] === 'h') || (dirs[0] === 'h' && dirs[1] === 'v'))) out.push(`cell ${c},${r}: crossing is not straight at a right angle (${dirs.join(',')})`);
  }
  const floor = new Set<number>([KIND_CODE['room-floor'], KIND_CODE.doorway, KIND_CODE.corridor, KIND_CODE.bridge]);
  const kinds = maze.tiles.kinds;
  for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) {
    const k = kinds[r * width + c] as number;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const x = c + dc;
      const y = r + dr;
      if (x < 0 || y < 0 || x >= width || y >= height) { if (floor.has(k)) out.push(`floor at the border ${c},${r}`); continue; }
      const n = kinds[y * width + x] as number;
      if (floor.has(k) && n === KIND_CODE.empty) out.push(`floor ${c},${r} not enclosed`);
    }
    if (k === KIND_CODE.wall) {
      let touches = false;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const x = c + dc;
        const y = r + dr;
        if (x >= 0 && y >= 0 && x < width && y < height && floor.has(kinds[y * width + x] as number)) touches = true;
      }
      if (!touches) out.push(`wall ${c},${r} touches no floor`);
    }
  }
  return [...new Set(out)];
}
