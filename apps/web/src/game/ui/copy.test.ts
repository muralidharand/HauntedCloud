import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COACH_MARKS, GOAL_LINES, INTRO_CARDS, NO_SINGLE_FIX, SEAL_BUTTON, TIPS, WIN_TITLE } from './copy';

const steering = readFileSync(path.resolve(__dirname, '../../../../../.kiro/steering/game-design.md'), 'utf8');
const part = steering.slice(steering.indexOf('## Plain meanings, intro and first-run wording'), steering.indexOf('## Game feel values'));
const cells = (line: string): string[] => line.split('|').slice(1, -1).map((c) => c.trim());
const tableRows = (text: string): string[][] => text.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| ---')).map(cells);

describe('copy matches the steering wording', () => {
  it('the intro cards', () => {
    const rows = tableRows(part).filter((r) => /^[123]$/.test(r[0] as string) && r.length === 2);
    expect(rows.map((r) => r[1])).toEqual([...INTRO_CARDS]);
  });
  it('the coach marks', () => {
    const rows = tableRows(part).filter((r) => /^[1-4]$/.test(r[0] as string) && r.length === 3);
    expect(rows.map((r) => r[2])).toEqual(COACH_MARKS.map((m) => m.text));
  });
  it('the goal lines, win title, seal button and fallback', () => {
    for (const line of [GOAL_LINES.choosing, GOAL_LINES.playing, GOAL_LINES.won, GOAL_LINES.sealed]) expect(part, line).toContain(line);
    for (const text of [WIN_TITLE, SEAL_BUTTON, NO_SINGLE_FIX]) expect(part, text).toContain(text);
  });
  it('every tip equals its steering row, and every steering row has a tip', () => {
    const rows = tableRows(part).filter((r) => r.length === 4 && r[0] !== 'Item');
    expect(rows.length).toBeGreaterThan(20);
    for (const row of rows) {
      const tip = TIPS.find((t) => t.item === row[0]);
      expect(tip, `no tip for "${row[0]}"`).toBeDefined();
      expect(tip?.name).toBe(row[1]);
      expect(tip?.meaning).toBe(row[2]);
      expect(tip?.cloud).toBe(row[3] === '(none)' ? '' : row[3]);
    }
    expect(TIPS.length).toBe(rows.length);
  });
  it('every tip is complete: a meaning, a cloud line unless the item is only part of the game, and at most 200 characters', () => {
    const ids = new Set<string>();
    for (const t of TIPS) {
      expect(ids.has(t.id), `duplicate id ${t.id}`).toBe(false);
      ids.add(t.id);
      expect(t.meaning.length, t.id).toBeGreaterThan(0);
      expect(t.meaning.length + t.cloud.length, t.id).toBeLessThanOrEqual(200);
    }
    const gameOnly = ['restart', 'back', 'replay', 'lights-on', 'reduce-motion', 'how-to-play', 'sound'];
    for (const t of TIPS) if (!gameOnly.includes(t.id)) expect(t.cloud.length, `${t.id} needs an "In the cloud" line`).toBeGreaterThan(0);
  });
});
