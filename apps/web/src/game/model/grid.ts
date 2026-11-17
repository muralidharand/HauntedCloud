/** Integer grid geometry: ring squares, room rectangles and ports. No trigonometry. */
import { PORT_OFFSETS_H, PORT_OFFSETS_V, ROOM_H, ROOM_W } from './constants';
import type { Cell, Rect, Side } from './types';

export const SIDES: readonly Side[] = ['N', 'E', 'S', 'W'];
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;
export const sideIndex = (s: Side): number => SIDES.indexOf(s);

/** The i-th cell (clockwise from the top-left corner) of the square outline at Chebyshev distance h from the centre. */
export function perimeterCell(cx: number, cy: number, h: number, t: number): Cell {
  const len = 2 * h;
  const side = Math.floor(t / len);
  const off = t % len;
  switch (side) {
    case 0:
      return { c: cx - h + off, r: cy - h };
    case 1:
      return { c: cx + h, r: cy - h + off };
    case 2:
      return { c: cx + h - off, r: cy + h };
    default:
      return { c: cx - h, r: cy + h - off };
  }
}
export const perimeterLength = (h: number): number => 8 * h;

/** Room rectangle whose centre cell is `centre`. */
export function rectAround(centre: Cell): Rect {
  return { c: centre.c - Math.floor(ROOM_W / 2), r: centre.r - Math.floor(ROOM_H / 2), w: ROOM_W, h: ROOM_H };
}
export const centreOf = (rect: Rect): Cell => ({ c: rect.c + Math.floor(rect.w / 2), r: rect.r + Math.floor(rect.h / 2) });

/** Free tiles between two rectangles (0 or less when they touch or overlap). */
export function rectGap(a: Rect, b: Rect): number {
  const gx = Math.max(a.c - (b.c + b.w), b.c - (a.c + a.w));
  const gy = Math.max(a.r - (b.r + b.h), b.r - (a.r + a.h));
  return Math.max(gx, gy);
}

export interface Port {
  side: Side;
  /** Free cell just outside the room. */
  cell: Cell;
}
/** The ports of a room in preference order: N, E, S, W, then by offset. */
export function portsOf(rect: Rect): Port[] {
  const ports: Port[] = [];
  for (const off of PORT_OFFSETS_H) ports.push({ side: 'N', cell: { c: rect.c + off, r: rect.r - 1 } });
  for (const off of PORT_OFFSETS_V) ports.push({ side: 'E', cell: { c: rect.c + rect.w, r: rect.r + off } });
  for (const off of PORT_OFFSETS_H) ports.push({ side: 'S', cell: { c: rect.c + off, r: rect.r + rect.h } });
  for (const off of PORT_OFFSETS_V) ports.push({ side: 'W', cell: { c: rect.c - 1, r: rect.r + off } });
  return ports;
}
