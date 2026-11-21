// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playSound, resetSounds, soundStore, soundUrl, SOUNDS } from './sound';
import { resetMemoryFlags } from './storage';

const made: { src: string; played: number }[] = [];
beforeEach(() => {
  made.length = 0;
  class FakeAudio {
    src: string;
    preload = '';
    volume = 1;
    currentTime = 0;
    played = 0;
    constructor(src: string) {
      this.src = src;
      made.push(this as unknown as { src: string; played: number });
    }
    play(): Promise<void> {
      this.played++;
      return Promise.reject(new Error('NotAllowedError')); // a browser may refuse: the game stays quiet, nothing throws
    }
  }
  vi.stubGlobal('Audio', FakeAudio);
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetSounds();
  resetMemoryFlags();
  window.localStorage.clear();
});

describe('sound', () => {
  it('is off by default: playing does nothing and loads nothing', () => {
    expect(soundStore.on()).toBe(false);
    playSound('footstep');
    expect(made).toEqual([]);
  });
  it('turning it on loads exactly the four files, remembers it, and plays from then on', () => {
    soundStore.set(true);
    expect(made.map((a) => a.src).sort()).toEqual(SOUNDS.map(soundUrl).sort());
    expect(window.localStorage.getItem('hauntedcloud:sound:v1')).toBe('1');
    expect(() => playSound('key')).not.toThrow();
    expect(made.find((a) => a.src.endsWith('key.ogg'))?.played).toBe(1);
  });
  it('turning it off stops it at once', () => {
    soundStore.set(true);
    soundStore.set(false);
    playSound('alarm');
    expect(made.find((a) => a.src.endsWith('alarm.ogg'))?.played).toBe(0);
    expect(window.localStorage.getItem('hauntedcloud:sound:v1')).toBe('0');
  });
  it('tells subscribers', () => {
    let n = 0;
    const off = soundStore.subscribe(() => n++);
    soundStore.set(true);
    off();
    soundStore.set(false);
    expect(n).toBe(1);
  });
});
