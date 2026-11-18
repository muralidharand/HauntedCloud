/** Corridors (one per ordered node pair) and Links (one per unordered pair), from the engine's own edge collapse. */
import { collapseEdges, compareStrings, edgeDetail, edgeKey, stepKey, stepLogged, type ChokeStep } from '@hauntedcloud/engine';
import type { Corridor, MazeInput } from './types';

/** Corridors between the given rooms, sorted by id. Self-loops are ignored (the engine ignores them for paths). */
export function corridorsFor(input: MazeInput, rooms: ReadonlySet<string>): Corridor[] {
  const collapsed = collapseEdges(input.graph);
  const chokeByKey = new Map<string, ChokeStep>();
  for (const c of input.chokePoints.edges) chokeByKey.set(stepKey(c), c);
  const out: Corridor[] = [];
  for (const [from, steps] of collapsed.out) {
    if (!rooms.has(from)) continue;
    for (const step of steps) {
      if (!rooms.has(step.to)) continue;
      const primary = step.primary;
      out.push({
        id: `${from}>${step.to}`,
        from,
        to: step.to,
        edgeIds: step.edges.map(edgeKey),
        edges: step.edges.map(edgeDetail),
        kinds: step.edges.map((e) => e.kind),
        kind: primary.kind,
        technique: primary.technique,
        weight: primary.weight,
        confidence: step.confidence,
        evidence: primary.evidence,
        logged: stepLogged(step.edges),
        state: step.confidence === 'conditional' ? 'maybe' : 'open',
        choke: chokeByKey.get(stepKey({ from, to: step.to, kind: primary.kind })) ?? null,
      });
    }
  }
  return out.sort((a, b) => compareStrings(a.id, b.id));
}

/** Unordered pairs `[a, b]` (a < b by code unit) that have at least one corridor, sorted. */
export function pairsOf(corridors: readonly Corridor[]): { a: string; b: string; ab: Corridor | null; ba: Corridor | null }[] {
  const map = new Map<string, { a: string; b: string; ab: Corridor | null; ba: Corridor | null }>();
  for (const c of corridors) {
    const [a, b] = compareStrings(c.from, c.to) < 0 ? [c.from, c.to] : [c.to, c.from];
    const key = `${a}\n${b}`;
    const entry = map.get(key) ?? { a, b, ab: null, ba: null };
    if (c.from === a) entry.ab = c;
    else entry.ba = c;
    map.set(key, entry);
  }
  return [...map.values()].sort((x, y) => compareStrings(x.a, y.a) || compareStrings(x.b, y.b));
}
