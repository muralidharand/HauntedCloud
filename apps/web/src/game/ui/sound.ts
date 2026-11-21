/**
 * Sound effects (game-design.md, "Sounds"): four CC0 files, off by default. Nothing is downloaded and nothing plays until the player
 * turns sound on with the HUD button (a click, so the browser allows audio). Plain HTMLAudioElement in the page layer; Phaser's own
 * audio stays off. A sound never carries a fact alone.
 */
import { SOUND_VOLUME } from '../render/motion';
import { readFlag, STORAGE_KEYS, writeFlag } from './storage';

export const SOUNDS = ['footstep', 'key', 'ward', 'alarm'] as const;
export type SoundName = (typeof SOUNDS)[number];
export const soundUrl = (name: SoundName): string => `/game/sfx/${name}.ogg`;

type Listener = () => void;
const listeners = new Set<Listener>();
const cache = new Map<SoundName, HTMLAudioElement>();

const load = (): void => {
  if (typeof Audio === 'undefined') return;
  for (const name of SOUNDS) {
    if (cache.has(name)) continue;
    const audio = new Audio(soundUrl(name));
    audio.preload = 'auto';
    audio.volume = SOUND_VOLUME;
    cache.set(name, audio);
  }
};

export const soundStore = {
  on(): boolean {
    return readFlag(STORAGE_KEYS.sound) === '1';
  },
  getServerSnapshot(): boolean {
    return false;
  },
  /** Turn sound on or off (called from the HUD button's click). Turning it on loads the four files. */
  set(on: boolean): void {
    writeFlag(STORAGE_KEYS.sound, on ? '1' : '0');
    if (on) load();
    for (const l of [...listeners]) l();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** Play one effect if sound is on. Never throws (a browser that refuses to play is just quiet). */
export function playSound(name: SoundName): void {
  if (!soundStore.on()) return;
  load();
  const audio = cache.get(name);
  if (audio === undefined) return;
  try {
    audio.currentTime = 0;
    const result = audio.play();
    if (result !== undefined) result.catch(() => undefined);
  } catch {
    /* quiet */
  }
}

/** Test helper: forget loaded files. */
export function resetSounds(): void {
  cache.clear();
}
