/** TileMap: semantic cell kinds and wall masks from rooms and routes. The renderer only maps kinds to tile indexes. */
import { CELL_KINDS, type CellKind, type Link, type Rect, type Route, type TileMap } from './types';

export const KIND_CODE: Record<CellKind, number> = Object.fromEntries(CELL_KINDS.map((k, i) => [k, i])) as Record<CellKind, number>;
const FLOOR_LIKE = new Set([KIND_CODE['room-floor'], KIND_CODE.doorway, KIND_CODE.corridor, KIND_CODE.bridge]);

export function tileMapFor(width: number, height: number, rects: Iterable<Rect>, links: readonly Link[]): TileMap {
  const kinds = new Uint8Array(width * height);
  for (const rect of rects) {
    for (let r = rect.r; r < rect.r + rect.h; r++) for (let c = rect.c; c < rect.c + rect.w; c++) kinds[r * width + c] = KIND_CODE['room-floor'];
  }
  for (const link of links) {
    if (link.route.tunnel) continue;
    const route: Route = link.route;
    route.cells.forEach((cell, i) => {
      const edge = i === 0 || i === route.cells.length - 1;
      kinds[cell.r * width + cell.c] = edge ? KIND_CODE.doorway : KIND_CODE.corridor;
    });
  }
  for (const link of links) {
    if (link.route.tunnel) continue;
    for (const b of link.route.bridges) kinds[b.r * width + b.c] = KIND_CODE.bridge;
  }
  const wallMask = new Uint8Array(width * height);
  const snapshot = kinds.slice();
  const floorAt = (c: number, r: number): boolean => c >= 0 && r >= 0 && c < width && r < height && FLOOR_LIKE.has(snapshot[r * width + c] as number);
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const idx = r * width + c;
      if (snapshot[idx] !== KIND_CODE.empty) continue;
      let near = false;
      for (let dr = -1; dr <= 1 && !near; dr++) for (let dc = -1; dc <= 1; dc++) if ((dr !== 0 || dc !== 0) && floorAt(c + dc, r + dr)) { near = true; break; }
      if (!near) continue;
      kinds[idx] = KIND_CODE.wall;
      wallMask[idx] = (floorAt(c, r - 1) ? 1 : 0) | (floorAt(c + 1, r) ? 2 : 0) | (floorAt(c, r + 1) ? 4 : 0) | (floorAt(c - 1, r) ? 8 : 0);
    }
  }
  return { width, height, kinds, wallMask };
}
