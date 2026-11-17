import { describe, expect, it } from 'vitest';
import { ICON_SIZE, ICONS, shade } from './textures';

describe('procedural icons', () => {
  it('are square bitmaps of ICON_SIZE with a colour for every drawn character', () => {
    for (const [key, icon] of Object.entries(ICONS)) {
      expect(icon.rows, key).toHaveLength(ICON_SIZE);
      for (const row of icon.rows) {
        expect(row.length, `${key}: ${row}`).toBe(ICON_SIZE);
        for (const ch of row) if (ch !== '.') expect(icon.palette[ch], `${key}: palette for ${ch}`).toBeDefined();
      }
    }
  });
  it('shade keeps channels in range', () => {
    expect(shade('#808080', 2)).toBe(0xffffff);
    expect(shade('#808080', 0)).toBe(0);
  });
});
