/**
 * Corridor routing on the tile grid (game-design.md: Routing, Ports, Bridges).
 * A* over (cell, direction) states, orthogonal moves, rooms and earlier routes as obstacles.
 * Deterministic: the queue orders by (f, insertion counter); directions N, E, S, W; ports in preference order.
 */
import { COST_BRIDGE, COST_STEP, COST_TURN, ROUTE_EXPANSION_CAP } from './constants';
import { DX, DY, portsOf, SIDES, sideIndex } from './grid';
import type { Cell, Link, Rect, Route } from './types';

export interface Occupancy {
  width: number;
  height: number;
  /** 0 free, -1 room, > 0 route (its number). */
  owner: Int32Array;
  /** 1 where a bridge crossing exists. */
  bridge: Uint8Array;
  /** roomIndex + 1 for the port cells of that room. */
  port: Int32Array;
  /** Outward side index of a port cell. */
  portSide: Uint8Array;
  rects: Rect[];
  // scratch (reused between searches)
  dist: Int32Array;
  stamp: Int32Array;
  parent: Int32Array;
  pkind: Uint8Array;
  runs: number;
}

export function createOccupancy(width: number, height: number, rects: Rect[]): Occupancy {
  const n = width * height;
  const occ: Occupancy = {
    width,
    height,
    owner: new Int32Array(n),
    bridge: new Uint8Array(n),
    port: new Int32Array(n),
    portSide: new Uint8Array(n),
    rects,
    dist: new Int32Array(n * 4),
    stamp: new Int32Array(n * 4),
    parent: new Int32Array(n * 4),
    pkind: new Uint8Array(n * 4),
    runs: 0,
  };
  rects.forEach((rect, i) => {
    for (let r = rect.r; r < rect.r + rect.h; r++) for (let c = rect.c; c < rect.c + rect.w; c++) occ.owner[r * width + c] = -1;
    for (const p of portsOf(rect)) {
      if (p.cell.c < 0 || p.cell.r < 0 || p.cell.c >= width || p.cell.r >= height) continue;
      const idx = p.cell.r * width + p.cell.c;
      occ.port[idx] = i + 1;
      occ.portSide[idx] = sideIndex(p.side);
    }
  });
  return occ;
}

/** Rebuild the occupancy of a laid-out maze (used to route one more link after the rooms and routes are fixed). */
export function occupancyOfLinks(width: number, height: number, rects: Rect[], links: readonly Link[]): Occupancy {
  const occ = createOccupancy(width, height, rects);
  const routed = links.filter((l): l is Link & { route: Route } => !l.route.tunnel);
  routed.forEach((link, i) => {
    const own = new Set(link.route.bridges.map((b) => b.r * width + b.c));
    for (const cell of link.route.cells) {
      const idx = cell.r * width + cell.c;
      if (!own.has(idx)) occ.owner[idx] = i + 1;
    }
    for (const b of link.route.bridges) occ.bridge[b.r * width + b.c] = 1;
  });
  return occ;
}

class Heap {
  private f: number[] = [];
  private q: number[] = [];
  private s: number[] = [];
  get size(): number {
    return this.f.length;
  }
  push(f: number, seq: number, state: number): void {
    let i = this.f.length;
    this.f.push(f);
    this.q.push(seq);
    this.s.push(state);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.less(i, p)) {
        this.swap(i, p);
        i = p;
      } else break;
    }
  }
  pop(): { f: number; state: number } {
    const top = { f: this.f[0] as number, state: this.s[0] as number };
    const lastF = this.f.pop() as number;
    const lastQ = this.q.pop() as number;
    const lastS = this.s.pop() as number;
    if (this.f.length > 0) {
      this.f[0] = lastF;
      this.q[0] = lastQ;
      this.s[0] = lastS;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.f.length && this.less(l, m)) m = l;
        if (r < this.f.length && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
  private less(a: number, b: number): boolean {
    return (this.f[a] as number) < (this.f[b] as number) || (this.f[a] === this.f[b] && (this.q[a] as number) < (this.q[b] as number));
  }
  private swap(a: number, b: number): void {
    const f = this.f[a] as number;
    const q = this.q[a] as number;
    const s = this.s[a] as number;
    this.f[a] = this.f[b] as number;
    this.q[a] = this.q[b] as number;
    this.s[a] = this.s[b] as number;
    this.f[b] = f;
    this.q[b] = q;
    this.s[b] = s;
  }
}


/**
 * Route one link from room `ia` to room `ib`. On success the occupancy is updated (cells owned, ports used,
 * bridges flagged) and the route is returned; on failure the occupancy is unchanged and null is returned.
 * `linkNo` is a positive number unique to this link in this occupancy.
 */
export function routeLink(occ: Occupancy, ia: number, ib: number, linkNo: number): Route | null {
  const { width, height, owner, bridge, port, portSide } = occ;
  const rectB = occ.rects[ib] as Rect;
  // The outermost ring of cells stays empty so that every floor cell can be walled in.
  const inb = (c: number, r: number): boolean => c >= 1 && r >= 1 && c < width - 1 && r < height - 1;
  const heur = (idx: number): number => {
    const c = idx % width;
    const r = (idx - c) / width;
    const dx = Math.max(rectB.c - c, 0, c - (rectB.c + rectB.w - 1));
    const dy = Math.max(rectB.r - r, 0, r - (rectB.r + rectB.h - 1));
    return Math.max(0, dx + dy - 1);
  };
  occ.runs += 1;
  const run = occ.runs;
  const heap = new Heap();
  let seq = 0;
  const relax = (state: number, g: number, parent: number, kind: number): void => {
    if (occ.stamp[state] === run && (occ.dist[state] as number) <= g) return;
    occ.stamp[state] = run;
    occ.dist[state] = g;
    occ.parent[state] = parent;
    occ.pkind[state] = kind;
    heap.push(g + heur(Math.floor(state / 4)), seq++, state);
  };
  /** True when no neighbour of (c, r) other than `skip` (a direction index) or the exempt room is occupied. */
  const clear = (c: number, r: number, skip: number, deferAhead: number, exemptRoom: number): boolean => {
    for (let k = 0; k < 4; k++) {
      if (k === skip || k === deferAhead) continue;
      const zc = c + DX[k]!;
      const zr = r + DY[k]!;
      if (!inb(zc, zr)) continue;
      const o = owner[zr * width + zc] as number;
      if (o === 0) continue;
      if (o === -1 && exemptRoom >= 0 && insideRect(occ.rects[exemptRoom] as Rect, zc, zr)) continue;
      return false;
    }
    return true;
  };

  // Sources: every unused port of room A, leaving the room (outward).
  for (const p of portsOf(occ.rects[ia] as Rect)) {
    if (!inb(p.cell.c, p.cell.r)) continue;
    const idx = p.cell.r * width + p.cell.c;
    if (owner[idx] !== 0) continue;
    const out = sideIndex(p.side);
    if (!clear(p.cell.c, p.cell.r, (out + 2) % 4, -1, ia)) continue;
    relax(idx * 4 + out, COST_STEP, -1, 0);
  }

  let goal = -1;
  let expanded = 0;
  while (heap.size > 0 && expanded < ROUTE_EXPANSION_CAP) {
    expanded += 1;
    const { state } = heap.pop();
    const cellIdx = Math.floor(state / 4);
    const d = state % 4;
    const g = occ.dist[state] as number;
    const yc = cellIdx % width;
    const yr = (cellIdx - yc) / width;
    if (port[cellIdx] === ib + 1 && occ.parent[state] !== -1) {
      goal = state;
      break;
    }
    const isStart = occ.parent[state] === -1;
    for (let q = 0; q < 3; q++) {
      const nd = q === 0 ? d : q === 1 ? (d + 1) % 4 : (d + 3) % 4;
      if (isStart && nd !== d) continue;
      const xc = yc + DX[nd]!;
      const xr = yr + DY[nd]!;
      if (!inb(xc, xr)) continue;
      const xi = xr * width + xc;
      const turn = nd !== d ? COST_TURN : 0;
      if (port[xi] !== 0) {
        // A port cell can only be entered as the goal: a free port of room B, moving inward.
        if (port[xi] === ib + 1 && owner[xi] === 0 && portSide[xi] === (nd + 2) % 4 && clear(xc, xr, (nd + 2) % 4, -1, ib)) {
          relax(xi * 4 + nd, g + COST_STEP + turn, state, 0);
        }
        continue;
      }
      if (owner[xi] !== 0) continue;
      const ac = xc + DX[nd]!;
      const ar = xr + DY[nd]!;
      const aheadOwned = inb(ac, ar) && owner[ar * width + ac] !== 0;
      if (!clear(xc, xr, (nd + 2) % 4, aheadOwned ? nd : -1, -1)) continue;
      if (!aheadOwned) {
        relax(xi * 4 + nd, g + COST_STEP + turn, state, 0);
        continue;
      }
      // Bridge: cross one earlier route straight through at a right angle.
      const bi = ar * width + ac;
      const lc = ac + DX[nd]!;
      const lr = ar + DY[nd]!;
      if (!inb(lc, lr)) continue;
      const li = lr * width + lc;
      const l = owner[bi] as number;
      if (l <= 0 || bridge[bi] || port[bi] !== 0 || owner[li] !== 0 || port[li] !== 0) continue;
      const p1 = (nd + 1) % 4;
      const p2 = (nd + 3) % 4;
      const n1 = inb(ac + DX[p1]!, ar + DY[p1]!) ? owner[(ar + DY[p1]!) * width + ac + DX[p1]!] : 0;
      const n2 = inb(ac + DX[p2]!, ar + DY[p2]!) ? owner[(ar + DY[p2]!) * width + ac + DX[p2]!] : 0;
      if (n1 !== l || n2 !== l) continue;
      let nearPort = false;
      for (let k = 0; k < 4; k++) {
        const zc = ac + DX[k]!;
        const zr = ar + DY[k]!;
        if (inb(zc, zr) && port[zr * width + zc] !== 0) nearPort = true;
      }
      if (nearPort) continue;
      if (!clear(lc, lr, (nd + 2) % 4, -1, -1)) continue;
      relax(li * 4 + nd, g + turn + 3 * COST_STEP + COST_BRIDGE, state, 1);
    }
  }
  if (goal < 0) return null;

  // Reconstruct the cells from B back to A.
  const cells: Cell[] = [];
  const bridges: Cell[] = [];
  let s = goal;
  for (;;) {
    const ci = Math.floor(s / 4);
    const d = s % 4;
    const cell = { c: ci % width, r: Math.floor(ci / width) };
    cells.push(cell);
    const parent = occ.parent[s] as number;
    if (parent === -1) break;
    if (occ.pkind[s] === 1) {
      const b = { c: cell.c - DX[d]!, r: cell.r - DY[d]! };
      const x = { c: b.c - DX[d]!, r: b.r - DY[d]! };
      cells.push(b, x);
      bridges.push(b);
    }
    s = parent;
  }
  cells.reverse();
  const first = cells[0] as Cell;
  const last = cells[cells.length - 1] as Cell;
  const sideA = SIDES[portSide[first.r * width + first.c] as number]!;
  const sideB = SIDES[portSide[last.r * width + last.c] as number]!;
  const bridgeKeys = new Set(bridges.map((b) => b.r * width + b.c));
  for (const cell of cells) {
    const idx = cell.r * width + cell.c;
    if (bridgeKeys.has(idx)) bridge[idx] = 1;
    else owner[idx] = linkNo;
  }
  return { tunnel: false, cells, sideA, sideB, bridges: bridges.reverse() };
}

function insideRect(rect: Rect, c: number, r: number): boolean {
  return c >= rect.c && c < rect.c + rect.w && r >= rect.r && r < rect.r + rect.h;
}
