/**
 * Read-only test hook for Playwright: the maze is a canvas, so its state cannot be read from the page.
 * Loaded only when the build sets NEXT_PUBLIC_E2E=1 (a build-time constant; a normal build contains none of this).
 * The getters never change state. `chooseEntry`, `move` and `moveTo` call the same actions the keyboard and the pointer call.
 */
import { pickExit, type Direction } from './model/directions';
import { activeEffects, reducedMotionStore } from './render/motion';
import { keysFor } from './model/keys';
import { revealed } from './model/reveal';
import { scoreOf } from './model/score';
import { decoyState } from './model/decoys';
import { CELL_KINDS, type CorridorState, type DecoyState, type Maze, type Run, type RoomState, type RunAction } from './model/types';

export interface MazeHook {
  rooms(): { id: string; c: number; r: number; w: number; h: number; revealed: boolean; state: RoomState; isEntryPoint: boolean; isCrownJewel: boolean }[];
  corridors(): { id: string; from: string; to: string; state: CorridorState; logged: boolean | null }[];
  /** The marker (the ghost in the theme): the alpha it was last drawn with. */
  ghost(): { alpha: number };
  links(): { a: string; b: string; cells: number; tunnel: boolean; bridges: number }[];
  tunnels(): number;
  tileCounts(): Record<string, number>;
  size(): { width: number; height: number };
  player(): { room: string | null; status: Run['status']; visited: string[]; notice: string | null };
  keys(): { identityKeys: string[]; adminKey: string | null };
  log(): { from: string; to: string; kind: string; technique: string }[];
  score(): { weight: number; par: number | null; rating: string | null };
  phase(): 'before' | 'after-fix';
  noRoute(): boolean;
  animations(): boolean;
  /** Number of effects (tweens, flights) still running; 0 when everything has settled. */
  animating(): number;
  /** Phaser tweens running now (always 0 under reduced motion). */
  tweens(): number;
  /** The red fog overlays on screen: room, hop and opacity (1 = fully shown). */
  fog(): { room: string; hop: number; alpha: number }[];
  /** The ambient layer: torches drawn, whether fog is drifting, live fog particles. */
  ambient(): { torches: number; fogEmitting: boolean; fogParticles: number };
  /** True when reduced motion is on (OS setting or the in-game toggle). */
  reducedMotion(): boolean;
  /** Test id (or tag) of the element that has keyboard focus. */
  focus(): string;
  hidden(): { rooms: number; bridges: number };
  blast(): string | null;
  replayIndex(): number | null;
  /** The decoy props of the maze: room, state (waiting, lit, blind) and the engine's two step numbers. */
  lanterns(): { id: string; room: string; state: DecoyState; detectedAtStep: number | null; firstAlertedStep: number | null }[];
  chooseEntry(id: string): void;
  move(direction: Direction): void;
  moveTo(id: string): void;
  /** Camera zoom (1 = one pixel per source pixel). */
  zoom(): number;
  /** Zoom out to show the whole maze (the camera otherwise fits the entry points or follows the player). */
  viewAll(): void;
  /** Page pixels of a room's centre. */
  pagePosition(id: string): { x: number; y: number } | null;
  /** Page pixels of the middle cell of the route between two rooms (null for a tunnel or no link). */
  routePosition(a: string, b: string, fraction?: number): { x: number; y: number } | null;
}

declare global {
  interface Window {
    /** Present only in builds made with NEXT_PUBLIC_E2E=1 (Playwright). Separate from __hcTest, which the graph view replaces. */
    __hcMaze?: MazeHook;
  }
}

export interface HookSource {
  maze: Maze;
  run: Run;
  onRun: (action: RunAction) => void;
}
export interface HookGame {
  screenPosition(id: string): { x: number; y: number } | null;
  cellPosition(c: number, r: number): { x: number; y: number };
  viewAll(): void;
  zoom(): number;
  markerAlpha(): number;
  activeTweens(): number;
  fogState(): { room: string; hop: number; alpha: number }[];
  ambientState(): { torches: number; fogEmitting: boolean; fogParticles: number };
}

export function buildHook(source: () => HookSource, game: () => HookGame | null, canvas: () => HTMLElement | null): MazeHook {
  return {
    rooms: () => {
      const { maze, run } = source();
      const seen = revealed(maze, run);
      return [...maze.rooms.values()].map((r) => ({ id: r.id, ...r.rect, revealed: seen.has(r.id), state: r.state, isEntryPoint: r.isEntryPoint, isCrownJewel: r.isCrownJewel }));
    },
    corridors: () => [...source().maze.corridors.values()].map((c) => ({ id: c.id, from: c.from, to: c.to, state: c.state, logged: c.logged })),
    ghost: () => ({ alpha: game()?.markerAlpha() ?? 1 }),
    links: () =>
      source().maze.links.map((l) => ({ a: l.a, b: l.b, cells: l.route.tunnel ? 0 : l.route.cells.length, tunnel: l.route.tunnel, bridges: l.route.tunnel ? 0 : l.route.bridges.length })),
    tunnels: () => source().maze.tunnels,
    tileCounts: () => {
      const counts: Record<string, number> = {};
      for (const k of source().maze.tiles.kinds) counts[CELL_KINDS[k] as string] = (counts[CELL_KINDS[k] as string] ?? 0) + 1;
      return counts;
    },
    size: () => ({ width: source().maze.width, height: source().maze.height }),
    player: () => {
      const { run } = source();
      return { room: run.path[run.path.length - 1] ?? null, status: run.status, visited: [...run.path], notice: run.notice };
    },
    keys: () => {
      const { maze, run } = source();
      const k = keysFor(maze, run);
      return { identityKeys: k.identityKeys, adminKey: k.adminKey === null ? null : k.adminKey.reason };
    },
    log: () => source().run.moves.map((m) => ({ from: m.from, to: m.to, kind: m.step.kind, technique: m.step.technique })),
    score: () => {
      const { maze, run } = source();
      const s = scoreOf(maze, run);
      return { weight: s.weight, par: s.par, rating: s.rating };
    },
    phase: () => source().maze.phase,
    noRoute: () => source().maze.noRoute,
    animations: () => !reducedMotionStore.get(),
    animating: () => activeEffects(),
    tweens: () => game()?.activeTweens() ?? 0,
    fog: () => game()?.fogState() ?? [],
    ambient: () => game()?.ambientState() ?? { torches: 0, fogEmitting: false, fogParticles: 0 },
    reducedMotion: () => reducedMotionStore.get(),
    focus: () => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName ?? '',
    hidden: () => ({ rooms: source().maze.hiddenRooms, bridges: source().maze.hiddenBridges }),
    blast: () => source().run.blast,
    replayIndex: () => source().run.replay?.index ?? null,
    lanterns: () => {
      const { maze, run } = source();
      return maze.decoys.map((d) => ({ id: d.id, room: d.room, state: decoyState(maze, run, d), detectedAtStep: d.detectedAtStep, firstAlertedStep: d.firstAlertedStep }));
    },
    chooseEntry: (id) => source().onRun({ type: 'choose-entry', room: id }),
    move: (direction) => {
      const s = source();
      const exit = pickExit(s.maze, s.run, direction);
      if (exit !== null) s.onRun({ type: 'move', room: exit.corridor.to });
    },
    moveTo: (id) => source().onRun({ type: 'move', room: id }),
    viewAll: () => game()?.viewAll(),
    zoom: () => game()?.zoom() ?? 0,
    pagePosition: (id) => {
      const p = game()?.screenPosition(id) ?? null;
      const el = canvas();
      if (p === null || el === null) return null;
      const box = el.getBoundingClientRect();
      return { x: box.left + p.x, y: box.top + p.y };
    },
    routePosition: (a, b, fraction = 0.5) => {
      const [x, y] = a < b ? [a, b] : [b, a];
      const link = source().maze.links.find((l) => l.a === x && l.b === y);
      const g = game();
      const el = canvas();
      if (!link || link.route.tunnel || g === null || el === null) return null;
      const cell = link.route.cells[Math.min(link.route.cells.length - 1, Math.floor(link.route.cells.length * fraction))]!;
      const p = g.cellPosition(cell.c, cell.r);
      const box = el.getBoundingClientRect();
      return { x: box.left + p.x, y: box.top + p.y };
    },
  };
}
