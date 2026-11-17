/** The only place that knows tile indexes of the CC0 tilesheet (Kenney "Tiny Dungeon", 16 x 16, 12 x 11 tiles, row-major). */
import { TILESHEET_COLUMNS } from '../assets';
import { CELL_KINDS, type CellKind, type TileMap } from '../model/types';

export const SHEET_TILE_COUNT = 132;
/** Tile index for a cell kind; -1 draws nothing. Walls use WALL_TILE. */
export const CELL_TILE: Record<CellKind, number> = {
  empty: -1,
  'room-floor': 49, // sand floor with speckles
  corridor: 48, // plain sand floor
  doorway: 33, // wooden door, open, in a stone frame
  bridge: 79, // planks with metal rails
  wall: 40, // grey stone brick
};
/** Wall tile by the 4-bit mask of neighbouring floor cells (N=1, E=2, S=4, W=8). A wall that only touches floor diagonally is the lighter brick. */
export const WALL_TILE: readonly number[] = Array.from({ length: 16 }, (_, mask) => (mask === 0 ? 57 : 40));
/** The sprite frame of the player marker in the same sheet. */
export const PLAYER_FRAME = 88;

export function tileIndexFor(kind: CellKind, wallMask: number): number {
  return kind === 'wall' ? (WALL_TILE[wallMask] as number) : CELL_TILE[kind];
}

/** Row-major tile indexes for a Phaser tilemap. */
export function tileData(tiles: TileMap): number[][] {
  const rows: number[][] = [];
  for (let r = 0; r < tiles.height; r++) {
    const row: number[] = [];
    for (let c = 0; c < tiles.width; c++) {
      const i = r * tiles.width + c;
      row.push(tileIndexFor(CELL_KINDS[tiles.kinds[i] as number] as CellKind, tiles.wallMask[i] as number));
    }
    rows.push(row);
  }
  return rows;
}

export const sheetRows = (): number => SHEET_TILE_COUNT / TILESHEET_COLUMNS;
