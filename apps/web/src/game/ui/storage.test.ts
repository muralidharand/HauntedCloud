// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearFlag, readFlag, resetMemoryFlags, writeFlag } from './storage';

afterEach(() => {
  vi.restoreAllMocks();
  resetMemoryFlags();
  window.localStorage.clear();
});

describe('storage flags', () => {
  it('stores and clears a value in localStorage', () => {
    writeFlag('k', '1');
    expect(window.localStorage.getItem('k')).toBe('1');
    expect(readFlag('k')).toBe('1');
    clearFlag('k');
    expect(readFlag('k')).toBeNull();
    expect(window.localStorage.getItem('k')).toBeNull();
  });
  it('works when localStorage throws on every call: the value lives in memory for the page load', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readFlag('k')).toBeNull();
    expect(() => writeFlag('k', '1')).not.toThrow();
    expect(readFlag('k')).toBe('1');
    expect(() => clearFlag('k')).not.toThrow();
    expect(readFlag('k')).toBeNull();
  });
});
