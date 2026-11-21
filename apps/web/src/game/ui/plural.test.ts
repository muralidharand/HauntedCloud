import { describe, expect, it } from 'vitest';
import { count, plural } from './plural';

describe('plural', () => {
  it('uses the singular only for exactly 1', () => {
    expect(plural(1, 'bridge', 'bridges')).toBe('bridge');
    for (const n of [0, 2, 3, 11, 100]) expect(plural(n, 'bridge', 'bridges')).toBe('bridges');
  });
  it('builds a count label', () => {
    expect(count(1, 'room', 'rooms')).toBe('1 room');
    expect(count(0, 'room', 'rooms')).toBe('0 rooms');
    expect(count(3, 'path', 'paths')).toBe('3 paths');
  });
});
