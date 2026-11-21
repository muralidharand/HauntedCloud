// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as motion from './motion';
import { createFlashGate, reducedMotionStore, registerEffect, settleAll, activeEffects, TOKENS } from './motion';
import { resetMemoryFlags } from '../ui/storage';

const steering = readFileSync(path.resolve(__dirname, '../../../../../.kiro/steering/game-design.md'), 'utf8');
const section = steering.slice(steering.indexOf('## Game feel values'), steering.indexOf('## Visual style'));
const rows = section.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| ---') && !l.startsWith('| Value'));
const rowNames = (row: string): string[] => [...(row.split('|')[1] ?? '').matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((m) => m[1] as string);
const numbers = (text: string): string[] => [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);

afterEach(() => {
  resetMemoryFlags();
  window.localStorage.clear();
});

describe('motion tokens match the steering table', () => {
  it('every token of the table exists in code, and every numeric token of code is in the table with its value', () => {
    const inTable = new Map<string, string>();
    for (const row of rows) for (const name of rowNames(row)) inTable.set(name, row.split('|')[2] ?? '');
    for (const [name, rule] of inTable) {
      if (name === 'MENACE_HIGH' || name === 'MOVE_EASE') continue;
      expect(Object.keys(TOKENS), `${name} is in the steering table but not in motion.ts`).toContain(name);
      expect(numbers(rule), `${name} = ${TOKENS[name]}`).toContain(String(TOKENS[name]));
    }
    for (const name of Object.keys(TOKENS)) expect([...inTable.keys()], `${name} is in motion.ts but not in the steering table`).toContain(name);
  });
  it('the easings are the closed list of the table, each with a Phaser and a CSS form', () => {
    const line = rows.find((r) => r.startsWith('| Easings')) ?? '';
    const listed = [...(line.split('Each maps')[0] ?? '').matchAll(/`([a-z-]+)`/g)].map((m) => m[1]);
    expect(Object.keys(motion.EASE).sort()).toEqual([...listed].sort());
    for (const e of Object.values(motion.EASE)) {
      expect(e.phaser.length).toBeGreaterThan(0);
      expect(e.css.length).toBeGreaterThan(0);
    }
    expect(Object.keys(motion.EASE)).toContain(motion.MOVE_EASE);
  });
  it('the storage keys match the table', async () => {
    const { STORAGE_KEYS } = await import('../ui/storage');
    for (const key of Object.values(STORAGE_KEYS)) expect(section).toContain(key);
  });
});

describe('flash gate', () => {
  it('lets at most 3 flashes pass in any second, however many are requested', () => {
    let now = 0;
    const gate = createFlashGate(() => now);
    let passed = 0;
    for (let i = 0; i < 50; i++) {
      now = i * 10; // 50 requests in 500 ms
      if (gate.request()) passed++;
    }
    expect(passed).toBe(3);
    now = 1000;
    expect(gate.request()).toBe(true); // the first one has left the window
    // Any 1000 ms window of a long run holds at most 3.
    const stamps: number[] = [];
    const g2 = createFlashGate(() => now);
    for (let t = 0; t < 10_000; t += 37) {
      now = t;
      if (g2.request()) stamps.push(t);
    }
    for (const s of stamps) expect(stamps.filter((x) => x >= s && x < s + 1000).length).toBeLessThanOrEqual(3);
  });
});

describe('settle registry', () => {
  it('finishes every running effect once and empties the registry', () => {
    let finished = 0;
    registerEffect(() => finished++);
    const off = registerEffect(() => finished++);
    off(); // natural end of the second one
    expect(activeEffects()).toBe(1);
    settleAll();
    expect(finished).toBe(1);
    expect(activeEffects()).toBe(0);
    settleAll();
    expect(finished).toBe(1);
  });
});

describe('reduced motion store', () => {
  it('is on when the toggle is on, and tells subscribers', () => {
    expect(reducedMotionStore.get()).toBe(false);
    let calls = 0;
    const off = reducedMotionStore.subscribe(() => calls++);
    reducedMotionStore.setToggle(true);
    expect(reducedMotionStore.get()).toBe(true);
    expect(calls).toBe(1);
    reducedMotionStore.setToggle(false);
    expect(reducedMotionStore.get()).toBe(false);
    off();
    reducedMotionStore.setToggle(true);
    expect(calls).toBe(2);
  });
  it('is on when the OS asks for it, and follows a change', () => {
    let matches = true;
    const handlers = new Set<() => void>();
    window.matchMedia = ((q: string) => ({
      matches,
      media: q,
      addEventListener: (_: string, h: () => void) => handlers.add(h),
      removeEventListener: (_: string, h: () => void) => handlers.delete(h),
    })) as unknown as typeof window.matchMedia;
    expect(reducedMotionStore.get()).toBe(true);
    let calls = 0;
    const off = reducedMotionStore.subscribe(() => calls++);
    matches = false;
    for (const h of handlers) h();
    expect(calls).toBe(1);
    expect(reducedMotionStore.get()).toBe(false);
    off();
    expect(handlers.size).toBe(0);
  });
});
