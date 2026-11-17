import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CELL_KINDS } from '../model/types';
import { CELL_TILE, PLAYER_FRAME, SHEET_TILE_COUNT, WALL_TILE, tileIndexFor } from './tilemap';

describe('tile tables', () => {
  it('map every cell kind and every wall mask to an index inside the sheet', () => {
    for (const kind of CELL_KINDS) {
      const i = CELL_TILE[kind];
      expect(i).toBeGreaterThanOrEqual(-1);
      expect(i).toBeLessThan(SHEET_TILE_COUNT);
    }
    expect(WALL_TILE).toHaveLength(16);
    for (let mask = 0; mask < 16; mask++) {
      const i = tileIndexFor('wall', mask);
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(SHEET_TILE_COUNT);
    }
    expect(PLAYER_FRAME).toBeLessThan(SHEET_TILE_COUNT);
  });
  it('the tilesheet is bundled with its licence', () => {
    const dir = fileURLToPath(new URL('../../../public/game/tiles/', import.meta.url));
    expect(existsSync(`${dir}tiny-dungeon.png`)).toBe(true);
    expect(readFileSync(`${dir}LICENSE-tiny-dungeon.txt`, 'utf8')).toMatch(/Creative Commons Zero|CC0/);
  });
});
