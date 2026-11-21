/**
 * Motion tokens: every duration, easing, distance and count of the renderer and the UI. The single source is the
 * "Game feel values" table in `.kiro/steering/game-design.md`; `motion.test.ts` keeps this file equal to it. No Phaser or
 * React import here, so both the scene and the HUD can use it. Motion shows Model state and never decides it.
 */
import type { RunAction } from '../model/types';
import { readFlag, STORAGE_KEYS, writeFlag } from '../ui/storage';

export const EASE = {
  linear: { phaser: 'Linear', css: 'linear' },
  'quad-out': { phaser: 'Quad.easeOut', css: 'cubic-bezier(0.5, 1, 0.89, 1)' },
  'cubic-out': { phaser: 'Cubic.easeOut', css: 'cubic-bezier(0.33, 1, 0.68, 1)' },
  'back-out': { phaser: 'Back.easeOut', css: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
  'sine-in-out': { phaser: 'Sine.easeInOut', css: 'cubic-bezier(0.37, 0, 0.63, 1)' },
} as const;
export type EaseName = keyof typeof EASE;

export const MOVE_TWEEN_MS = 300;
export const MOVE_EASE: EaseName = 'cubic-out';
export const CAMERA_FOLLOW_MS = 250;
export const PUFF_MS = 350;
export const PUFF_PARTICLES = 8;
export const SHAKE_MS = 160;
export const SHAKE_PX = 3;
export const WARD_GLOW_MS = 400;
export const FOG_FADE_MS = 350;
export const REACHABLE_PULSE_MS = 1600;
export const REACHABLE_PULSE_ALPHA = 0.75;
export const KEY_POP_MS = 200;
export const KEY_FLY_MS = 450;
export const RING_BUMP_MS = 200;
export const FLASH_MS = 180;
export const FLASH_ALPHA = 0.35;
export const SCREEN_SHAKE_MS = 200;
export const SCREEN_SHAKE_PX = 2;
export const TOAST_MS = 4000;
export const TOAST_IN_MS = 200;
export const TOAST_OUT_MS = 200;
export const TOAST_MAX = 3;
export const WIN_BOUNCE_MS = 500;
export const CONFETTI_PARTICLES = 40;
export const CONFETTI_MS = 1200;
export const CARD_SLIDE_MS = 300;
export const COUNT_UP_MS = 600;
export const STAMP_MS = 250;
export const BAR_TWEEN_MS = 400;
export const PULSE_MS = 1200;
export const BOB_PX = 2;
export const BOB_MS = 900;
export const TRAIL_PARTICLES = 24;
export const FOG_RING_MS = 300;
export const POP_MS = 200;
export const WARD_DROP_MS = 350;
export const DISSOLVE_MS = 500;
export const FLICKER_MS = 650;
export const IGNITE_MS = 300;
export const ALARM_PULSE_MS = 400;
export const HOVER_MS = 120;
export const PRESS_MS = 80;
export const PANEL_MS = 180;
export const REDUCED_FADE_MS = 120;
export const MAX_FLASHES_PER_SECOND = 3;
export const PARTICLE_CAP = 90;
export const TORCH_FLICKER_MS = 420;
export const TORCH_MAX = 12;
export const AMBIENT_FOG_PARTICLES = 10;
export const AMBIENT_FOG_MS = 9000;
export const AMBIENT_FOG_ALPHA = 0.1;
export const VIGNETTE_ALPHA = 0.45;
export const SOUND_VOLUME = 0.4;
export const PERF_MEDIAN_MS = 20;
export const PERF_P95_MS = 33;

/** Every numeric token by name (the test compares it with the steering table). */
export const TOKENS: Readonly<Record<string, number>> = {
  MOVE_TWEEN_MS, CAMERA_FOLLOW_MS, PUFF_MS, PUFF_PARTICLES, SHAKE_MS, SHAKE_PX, WARD_GLOW_MS, FOG_FADE_MS, REACHABLE_PULSE_MS, REACHABLE_PULSE_ALPHA,
  KEY_POP_MS, KEY_FLY_MS, RING_BUMP_MS, FLASH_MS, FLASH_ALPHA, SCREEN_SHAKE_MS, SCREEN_SHAKE_PX, TOAST_MS, TOAST_IN_MS, TOAST_OUT_MS,
  TOAST_MAX, WIN_BOUNCE_MS, CONFETTI_PARTICLES, CONFETTI_MS, CARD_SLIDE_MS, COUNT_UP_MS, STAMP_MS, BAR_TWEEN_MS, PULSE_MS, BOB_PX,
  BOB_MS, TRAIL_PARTICLES, FOG_RING_MS, POP_MS, WARD_DROP_MS, DISSOLVE_MS, FLICKER_MS, IGNITE_MS, ALARM_PULSE_MS, HOVER_MS, PRESS_MS,
  PANEL_MS, REDUCED_FADE_MS, MAX_FLASHES_PER_SECOND, PARTICLE_CAP, PERF_MEDIAN_MS, PERF_P95_MS,
  TORCH_FLICKER_MS, TORCH_MAX, AMBIENT_FOG_PARTICLES, AMBIENT_FOG_MS, AMBIENT_FOG_ALPHA, VIGNETTE_ALPHA, SOUND_VOLUME,
};

// --- The flash gate -------------------------------------------------------------------------------------------------
export interface FlashGate {
  /** True when a flash may play now (and counts it). A denied flash is simply skipped; its text still appears. */
  request(): boolean;
}
/** At most `max` flashes in any sliding window of `windowMs`. Every flash, alarm pulse and burst passes through one gate. */
export function createFlashGate(now: () => number, max: number = MAX_FLASHES_PER_SECOND, windowMs = 1000): FlashGate {
  const stamps: number[] = [];
  return {
    request(): boolean {
      const t = now();
      while (stamps.length > 0 && t - (stamps[0] as number) >= windowMs) stamps.shift();
      if (stamps.length >= max) return false;
      stamps.push(t);
      return true;
    },
  };
}

// --- Settling running effects (animations never block input) -------------------------------------------------------
const running = new Set<() => void>();
/** Register a running effect. `finish` jumps it to its end state. Returns the function that unregisters it (call on natural end). */
export function registerEffect(finish: () => void): () => void {
  running.add(finish);
  return () => {
    running.delete(finish);
  };
}
/** Finish every running effect at its end state. Called before each key, click and Model action. */
export function settleAll(): void {
  for (const finish of [...running]) {
    running.delete(finish);
    finish();
  }
}
export const activeEffects = (): number => running.size;

// --- Reduced motion --------------------------------------------------------------------------------------------------
type Listener = () => void;
const listeners = new Set<Listener>();
const mediaQuery = (): MediaQueryList | null => {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  } catch {
    return null;
  }
};
/** True when the OS asks for reduced motion OR the in-game toggle is on. Read live. */
export const reducedMotionStore = {
  get(): boolean {
    return readFlag(STORAGE_KEYS.reduceMotion) === '1' || (mediaQuery()?.matches ?? false);
  },
  getServerSnapshot(): boolean {
    return false;
  },
  /** The in-game toggle alone. */
  toggleOn(): boolean {
    return readFlag(STORAGE_KEYS.reduceMotion) === '1';
  },
  setToggle(on: boolean): void {
    writeFlag(STORAGE_KEYS.reduceMotion, on ? '1' : '0');
    for (const l of [...listeners]) l();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    const query = mediaQuery();
    query?.addEventListener?.('change', listener);
    return () => {
      listeners.delete(listener);
      query?.removeEventListener?.('change', listener);
    };
  },
};

// One flash gate for the whole game: every flash, alarm pulse and burst asks it first.
export const flashGate: FlashGate = createFlashGate(() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));

// The last action the player took (set by the HUD's action wrapper, read once by the scene to tell a refused move from a note).
let lastAction: RunAction | null = null;
export const noteAction = (action: RunAction): void => {
  lastAction = action;
};
export const takeLastAction = (): RunAction | null => {
  const a = lastAction;
  lastAction = null;
  return a;
};
