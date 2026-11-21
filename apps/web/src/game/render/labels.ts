/**
 * Pure label helpers for the maze: fitting a room name into its room, and laying out the labels of the corridors so that no two
 * overlap (they are stacked around their anchor; one that does not fit is hidden behind a "+N" chip and listed in the corridor's
 * tip). No Phaser here, so the layout can be tested on the real houses.
 */
import { THEME } from '../theme';
import { closesText } from '../ui/plural';
import type { Cell, Corridor, Link, Maze } from '../model/types';
import { TILE_SIZE } from '../model/constants';

/** Label type size in world pixels. At the smallest fitted zoom (1.5) it is 12 px on screen. */
export const LABEL_PX = 8;
export const MIN_FITTED_ZOOM = 1.5;
export const MIN_LABEL_SCREEN_PX = 11;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const boxesOverlap = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The longest start of `name` that fits (`fits` measures it), with an ellipsis when something was cut. Never returns a cut name without it. */
export function fitText(name: string, fits: (text: string) => boolean): { text: string; truncated: boolean } {
  if (fits(name)) return { text: name, truncated: false };
  let lo = 0;
  let hi = name.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(`${name.slice(0, mid)}…`)) lo = mid;
    else hi = mid - 1;
  }
  return { text: `${name.slice(0, lo).trimEnd()}…`, truncated: true };
}

export interface LabelItem {
  id: string;
  /** Higher is placed first (closest to the anchor) and is the last to be hidden. */
  priority: number;
  /** The point the label belongs to (centre of the arrow of its corridor), world pixels. */
  anchor: { x: number; y: number };
  w: number;
  h: number;
  text: string;
}
export interface LabelPlacement {
  id: string;
  /** Top-left box, or null when the label is hidden (it is counted by the chip of its anchor). */
  box: Box | null;
}

const GAP = 2;
/** Candidate centres around the anchor, nearest first: above, below, further above, further below, then to the sides. */
function candidates(item: LabelItem): { x: number; y: number }[] {
  const step = item.h + GAP;
  const near = item.h / 2 + 7;
  const side = item.w / 2 + 9;
  const out: { x: number; y: number }[] = [];
  for (let k = 0; k < 4; k++) {
    out.push({ x: 0, y: -(near + k * step) });
    out.push({ x: 0, y: near + k * step });
  }
  for (let k = 0; k < 3; k++) {
    out.push({ x: side, y: -k * step });
    out.push({ x: -side, y: -k * step });
    out.push({ x: side, y: (k + 1) * step });
    out.push({ x: -side, y: (k + 1) * step });
  }
  return out;
}

/** Place labels without overlap, by priority then id; `obstacles` (rooms) are never covered. Deterministic. */
export function layoutLabels(items: readonly LabelItem[], obstacles: readonly Box[]): LabelPlacement[] {
  const placed: Box[] = [];
  const result = new Map<string, Box | null>();
  const order = [...items].sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const item of order) {
    let chosen: Box | null = null;
    for (const c of candidates(item)) {
      const box: Box = { x: item.anchor.x + c.x - item.w / 2, y: item.anchor.y + c.y - item.h / 2, w: item.w, h: item.h };
      if (obstacles.some((o) => boxesOverlap(box, o)) || placed.some((p) => boxesOverlap(box, p))) continue;
      chosen = box;
      break;
    }
    if (chosen !== null) placed.push(chosen);
    result.set(item.id, chosen);
  }
  return items.map((i) => ({ id: i.id, box: result.get(i.id) ?? null }));
}

/** The tags of a corridor, highest priority first (each is its own label). Text only: colour never carries them alone. */
export function corridorTags(c: Corridor): { text: string; priority: number }[] {
  const tags: { text: string; priority: number }[] = [];
  if (c.state === 'warded') tags.push({ text: THEME.fixApplied.label, priority: 6 });
  if (c.state === 'residual') tags.push({ text: 'residual', priority: 5 });
  if (c.state === 'new') tags.push({ text: 'new after fix', priority: 5 });
  if (c.state === 'maybe') tags.push({ text: THEME.conditionalEdge.label, priority: 4 });
  if (c.choke !== null) tags.push({ text: `${THEME.chokePoint.label}: ${closesText(c.choke.closes, c.choke.of)}`, priority: 3 });
  if (c.logged === false) tags.push({ text: THEME.unloggedCorridor.label, priority: 2 });
  return tags;
}

/** Where along a route the arrow (and its labels) of a direction sit: one third, two thirds, or the middle for a one-way route. */
export function arrowPoint(cells: readonly Cell[], fraction: number): { x: number; y: number; angle: number } {
  const i = Math.max(0, Math.min(cells.length - 1, Math.floor((cells.length - 1) * fraction)));
  const a = cells[Math.max(0, i - 1)] as Cell;
  const b = cells[Math.min(cells.length - 1, i + 1)] as Cell;
  const m = cells[i] as Cell;
  return { x: m.c * TILE_SIZE + TILE_SIZE / 2, y: m.r * TILE_SIZE + TILE_SIZE / 2, angle: Math.atan2(b.r - a.r, b.c - a.c) };
}

/** Per direction of a link: the corridor, the fraction along the route and whether the arrow points forward. */
export function linkDirections(link: Link): { corridor: Corridor; fraction: number; forward: boolean }[] {
  if (link.ab !== null && link.ba !== null) return [{ corridor: link.ab, fraction: 0.33, forward: true }, { corridor: link.ba, fraction: 0.67, forward: false }];
  if (link.ab !== null) return [{ corridor: link.ab, fraction: 0.5, forward: true }];
  if (link.ba !== null) return [{ corridor: link.ba, fraction: 0.5, forward: false }];
  return [];
}

/** Every label of the visible links as items to lay out. `measure` gives the box size of a text (Phaser in the game, an estimate in tests). */
export function linkLabelItems(maze: Maze, linkVisible: (l: Link) => boolean, measure: (text: string) => { w: number; h: number }): LabelItem[] {
  const items: LabelItem[] = [];
  for (const link of maze.links) {
    if (link.route.tunnel || !linkVisible(link)) continue;
    for (const d of linkDirections(link)) {
      const p = arrowPoint(link.route.cells, d.fraction);
      corridorTags(d.corridor).forEach((tag, i) => {
        const size = measure(tag.text);
        items.push({ id: `${d.corridor.from}>${d.corridor.to}#${i}`, priority: tag.priority, anchor: { x: p.x, y: p.y }, w: size.w, h: size.h, text: tag.text });
      });
    }
  }
  return items;
}

/** The corridor of a link a pointer or a tip is about, as plain text lines (all tags, so a hidden label is still readable). */
export function linkTipLines(link: Link): string[] {
  return linkDirections(link).map((d) => {
    const tags = corridorTags(d.corridor).map((t) => t.text);
    return `${d.corridor.technique} (${d.corridor.kind})${tags.length > 0 ? `: ${tags.join(', ')}` : ''}`;
  });
}
