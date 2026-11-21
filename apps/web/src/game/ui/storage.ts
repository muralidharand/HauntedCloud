/**
 * Storage for the few things the game remembers in the browser (intro seen, coach marks done, reduce motion, sound).
 * Every access is in try/catch. When `localStorage` is missing or throws (private mode, blocked), the value is kept in
 * memory for the page load, so the game works and nothing throws.
 */
const memory = new Map<string, string>();

const store = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

export function readFlag(key: string): string | null {
  try {
    const value = store()?.getItem(key);
    if (value !== undefined && value !== null) return value;
  } catch {
    /* use the in-memory value */
  }
  return memory.get(key) ?? null;
}

export function writeFlag(key: string, value: string): void {
  memory.set(key, value);
  try {
    store()?.setItem(key, value);
  } catch {
    /* kept in memory */
  }
}

export function clearFlag(key: string): void {
  memory.delete(key);
  try {
    store()?.removeItem(key);
  } catch {
    /* nothing to do */
  }
}

/** Test helper: forget the in-memory values. */
export function resetMemoryFlags(): void {
  memory.clear();
}

/** The keys (`game-design.md`, "Game feel values", "Storage keys"). */
export const STORAGE_KEYS = {
  introSeen: 'hauntedcloud:intro-seen:v1',
  coachSeen: 'hauntedcloud:coach-seen:v1',
  reduceMotion: 'hauntedcloud:reduce-motion:v1',
  sound: 'hauntedcloud:sound:v1',
} as const;
