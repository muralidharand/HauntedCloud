import { describe, expect, it } from 'vitest';
import { pointAt, polylineLength } from './path';

const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
describe('pointAt', () => {
  it('starts at the first point and ends at the last', () => {
    expect(pointAt(pts, 0)).toEqual({ x: 0, y: 0 });
    expect(pointAt(pts, 1)).toEqual({ x: 10, y: 10 });
    expect(pointAt(pts, -1)).toEqual({ x: 0, y: 0 });
    expect(pointAt(pts, 2)).toEqual({ x: 10, y: 10 });
  });
  it('walks the route in order at equal speed, turning at the corners', () => {
    expect(polylineLength(pts)).toBe(20);
    expect(pointAt(pts, 0.25)).toEqual({ x: 5, y: 0 });
    expect(pointAt(pts, 0.5)).toEqual({ x: 10, y: 0 });
    expect(pointAt(pts, 0.75)).toEqual({ x: 10, y: 5 });
  });
  it('never leaves the route: every point is on a segment', () => {
    for (let i = 0; i <= 20; i++) {
      const p = pointAt(pts, i / 20);
      expect(p.x === 10 || p.y === 0).toBe(true);
    }
  });
  it('handles one point, and repeated points', () => {
    expect(pointAt([{ x: 3, y: 4 }], 0.5)).toEqual({ x: 3, y: 4 });
    expect(pointAt([{ x: 1, y: 1 }, { x: 1, y: 1 }], 0.5)).toEqual({ x: 1, y: 1 });
    expect(pointAt([], 0.5)).toEqual({ x: 0, y: 0 });
  });
});
