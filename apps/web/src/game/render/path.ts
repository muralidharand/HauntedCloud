/** Points along a polyline by progress, for walking a route tile by tile. Pure. */
export interface Pt {
  x: number;
  y: number;
}

export function polylineLength(points: readonly Pt[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot((points[i] as Pt).x - (points[i - 1] as Pt).x, (points[i] as Pt).y - (points[i - 1] as Pt).y);
  return total;
}

/** The point at progress `t` (0 to 1) of the walk along `points` (the first point at 0, the last at 1; equal speed between). */
export function pointAt(points: readonly Pt[], t: number): Pt {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return { x: 0, y: 0 };
  if (t <= 0 || points.length === 1) return { x: first.x, y: first.y };
  if (t >= 1) return { x: last.x, y: last.y };
  const total = polylineLength(points);
  if (total === 0) return { x: last.x, y: last.y };
  let want = t * total;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Pt;
    const b = points[i] as Pt;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (want <= len) return len === 0 ? { x: b.x, y: b.y } : { x: a.x + ((b.x - a.x) * want) / len, y: a.y + ((b.y - a.y) * want) / len };
    want -= len;
  }
  return { x: last.x, y: last.y };
}
