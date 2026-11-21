/**
 * The Phaser scene: draws a Maze and a Run. It holds no game rules. It reads Model state (rooms, corridors, routes,
 * tile map, run) from the snapshot and turns pointer input into callbacks. Colours come from the design tokens.
 */
import * as Phaser from 'phaser';
import { colors, decoyNodeStyle, nodeTypeStyles, REMOVED_EDGE_OPACITY } from '../../analyst/tokens';
import { TILESHEET_URL } from '../assets';
import { DECOY_GLOW_ALPHA, DECOY_GLOW_RADIUS_TILES, INVISIBLE_CORRIDOR_ALPHA } from '../model/constants';
import { decoyState } from '../model/decoys';
import { centreOf } from '../model/grid';
import { revealed } from '../model/reveal';
import type { Cell, Corridor, DecoyState, Link, Maze, Rect, Room, Run } from '../model/types';
import { THEME } from '../theme';
import { exitsOf } from '../model/directions';
import { Director, type DirectorHost, type PageEffect } from './director';
import { deriveEvents } from './events';
import type { Pt } from './path';
import { arrowPoint, fitText, LABEL_PX, layoutLabels, linkDirections, linkLabelItems, linkTipLines, type Box } from './labels';
import { CAMERA_FOLLOW_MS, EASE, FLICKER_MS, REACHABLE_PULSE_ALPHA, REACHABLE_PULSE_MS, registerEffect, settleAll, takeLastAction } from './motion';
import { hexToNumber, ICON_SIZE, makeTextures, shade } from './textures';
import { tileData } from './tilemap';

const TILE = 16;
const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export interface Snapshot {
  maze: Maze;
  run: Run;
  /** Selected node or edge id (engine ids), or null. */
  selection: { kind: 'node' | 'edge'; id: string } | null;
  /** The entry point the keyboard has focused while choosing, or null. */
  focusEntry: string | null;
  /** Show every room and corridor (E2E builds only). */
  revealAll: boolean;
  reducedMotion: boolean;
  /** Hop number per room for the blast radius view, or null. */
  blastHops: ReadonlyMap<string, number> | null;
}

/** What the pointer is over, for the plain-language tip. 	ext is every label of a route (also those the layout hid). */
export type HoverTarget = { kind: 'room'; id: string; x: number; y: number } | { kind: 'link'; a: string; b: string; lines: string[]; x: number; y: number };
export interface SceneHandlers {
  onRoom: (id: string) => void;
  onRoute: (a: string, b: string, cell: Cell) => void;
  /** An effect that belongs to the page: a key flying to the key ring, the cursed-key flash, a toast. */
  onEffect?: (effect: PageEffect) => void;
  /** The pointer is over a room or a route (with its canvas position), or over nothing (null). */
  onHover?: (target: HoverTarget | null) => void;
  /** Called once the scene is created and can take snapshots. */
  onReady?: () => void;
  /** An asset could not be loaded (blocked or offline). */
  onError?: () => void;
}

const num = (hex: string): number => hexToNumber(hex);
const cellKey = (c: number, r: number): number => r * 100000 + c;

export class MazeScene extends Phaser.Scene {
  private snapshot: Snapshot | null = null;
  private handlers: SceneHandlers;
  private ready = false;
  private tilemapFor: Maze['tiles'] | null = null;
  private map: Phaser.Tilemaps.Tilemap | null = null;
  private dynamicObjects: Phaser.GameObjects.GameObject[] = [];
  private fitted = '';
  private lastFocus: string | null = null;
  private drag = { active: false, moved: false, x: 0, y: 0 };
  private director!: Director;
  ambientState(): { torches: number; fogEmitting: boolean; fogParticles: number } {
    return this.director?.ambientState() ?? { torches: 0, fogEmitting: false, fogParticles: 0 };
  }
  fogState(): { room: string; hop: number; alpha: number }[] {
    return this.director?.fogState() ?? [];
  }
  /** Alpha of the player marker as last drawn: the end-to-end tests read it. */
  get markerAlphaDrawn(): number {
    return this.director?.markerAlphaDrawn ?? 1;
  }
  private roomAt = new Map<number, string>();
  private linkAt = new Map<number, Link>();
  /** Rooms the player can move to now, with the corridor that leads there (empty when none). */
  private reachable = new Map<string, Corridor | null>();
  /** Rooms the player has seen (fog of war): nothing about a hidden room is ever shown in a tip. */
  private seenRooms: ReadonlySet<string> = new Set();
  /** What the pointer is over now (a room id or |b of a link), and the persistent highlight layer for it (never rebuilt by a redraw). */
  private hoverKey: string | null = null;
  private hoverLayer: Phaser.GameObjects.Graphics | null = null;

  constructor(handlers: SceneHandlers) {
    super('maze');
    this.handlers = handlers;
  }

  preload(): void {
    this.load.on('loaderror', () => this.handlers.onError?.());
    this.load.spritesheet('tiny', TILESHEET_URL, { frameWidth: TILE, frameHeight: TILE });
  }

  create(): void {
    makeTextures(this);
    this.director = new Director(this.directorHost());
    this.cameras.main.setBackgroundColor(num(colors.background));
    this.input.on('wheel', (_p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      const cam = this.cameras.main;
      cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.9 : 1.1), 0.25, 8));
      this.redraw();
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.drag = { active: true, moved: false, x: p.x, y: p.y };
    });
    this.hoverLayer = this.add.graphics();
    this.hoverLayer.setDepth(8.5);
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!p.isDown) this.hover(p);
      if (!this.drag.active || !p.isDown) return;
      const dx = p.x - this.drag.x;
      const dy = p.y - this.drag.y;
      if (!this.drag.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
      this.drag.moved = true;
      const cam = this.cameras.main;
      cam.scrollX -= dx / cam.zoom;
      cam.scrollY -= dy / cam.zoom;
      this.drag.x = p.x;
      this.drag.y = p.y;
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      const moved = this.drag.moved;
      this.drag.active = false;
      if (!moved) this.click(p.worldX, p.worldY);
    });
    this.game.canvas.addEventListener('pointerleave', () => this.setHover(null));
    this.scale.on('resize', () => {
      this.fitted = '';
      this.redraw();
    });
    // A hidden tab pauses every tween and particle (nothing animates unseen); a visible one resumes without a jump.
    const onVisibility = (): void => {
      if (document.hidden) this.tweens.pauseAll();
      else this.tweens.resumeAll();
      this.director.pauseAmbient(document.hidden);
    };
    document.addEventListener('visibilitychange', onVisibility);
    this.events.once('shutdown', () => document.removeEventListener('visibilitychange', onVisibility));
    this.events.once('destroy', () => document.removeEventListener('visibilitychange', onVisibility));
    this.ready = true;
    this.redraw();
    this.handlers.onReady?.();
  }

  setSnapshot(snapshot: Snapshot): void {
    // A new Model state arrived: finish every running effect first (animations never block input), then draw the state and play what changed.
    settleAll();
    const prev = this.snapshot;
    this.snapshot = snapshot;
    if (!this.ready) return;
    const events = deriveEvents(prev === null ? null : { maze: prev.maze, run: prev.run }, { maze: snapshot.maze, run: snapshot.run }, takeLastAction());
    this.redraw();
    this.director.play(events, prev, snapshot);
  }

  /** What the director may ask of the scene (see `DirectorHost`). */
  private directorHost(): DirectorHost {
    const centre = (c: number, r: number): Pt => ({ x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 });
    const linkOf = (maze: Maze, a: string, b: string): Link | undefined => maze.links.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
    const host: DirectorHost = {
      scene: this,
      snapshot: () => this.snapshot,
      restPoint: (room) => {
        const r = this.snapshot?.maze.rooms.get(room)?.rect;
        return r === undefined ? null : { x: r.c * TILE + 11, y: (r.r + r.h) * TILE - 11 };
      },
      routeCells: (from, to, maze) => {
        const link = linkOf(maze, from, to);
        if (link === undefined || link.route.tunnel) return [];
        const cells = link.a === from ? link.route.cells : [...link.route.cells].reverse();
        return cells.map((c) => centre(c.c, c.r));
      },
      routePoints: (from, to, maze) => [host.restPoint(from), ...host.routeCells(from, to, maze), host.restPoint(to)].filter((p): p is Pt => p !== null),
      wardPoint: (from, to, maze) => {
        const link = linkOf(maze, from, to);
        if (link === undefined || link.route.tunnel) return null;
        const d = linkDirections(link).find((x) => x.corridor.from === from && x.corridor.to === to);
        return d === undefined ? null : arrowPoint(link.route.cells, d.fraction);
      },
      roomRect: (room, maze) => {
        const r = maze.rooms.get(room)?.rect;
        return r === undefined ? null : this.rectOf(r);
      },
      redraw: () => this.redraw(),
      showPoint: (p) => this.moveCamera(p.x, p.y, false),
      emit: (effect) => this.handlers.onEffect?.(effect),
    };
    return host;
  }

  /** Canvas-relative CSS pixels of the centre of a room, or null. Used by the end-to-end tests. */
  screenPosition(id: string): { x: number; y: number } | null {
    const room = this.snapshot?.maze.rooms.get(id);
    if (!room) return null;
    const c = centreOf(room.rect);
    const cam = this.cameras.main;
    return { x: (c.c * TILE + TILE / 2 - cam.worldView.x) * cam.zoom, y: (c.r * TILE + TILE / 2 - cam.worldView.y) * cam.zoom };
  }

  /** Canvas-relative CSS pixels of the centre of a tile. */
  cellPosition(c: number, r: number): { x: number; y: number } {
    const cam = this.cameras.main;
    return { x: (c * TILE + TILE / 2 - cam.worldView.x) * cam.zoom, y: (r * TILE + TILE / 2 - cam.worldView.y) * cam.zoom };
  }

  get zoom(): number {
    return this.cameras.main.zoom;
  }

  /** The room or route under the pointer, for the tip, the pointer cursor and the corridor highlight. Hidden (fogged) rooms say nothing. */
  private hover(p: Phaser.Input.Pointer): void {
    const c = Math.floor(p.worldX / TILE);
    const r = Math.floor(p.worldY / TILE);
    const room = this.roomAt.get(cellKey(c, r));
    if (room !== undefined) {
      this.setHover(this.seenRooms.has(room) ? { kind: 'room', id: room, x: p.x, y: p.y } : null);
      return;
    }
    const link = this.linkAt.get(cellKey(c, r));
    if (link !== undefined && this.seenRooms.has(link.a) && this.seenRooms.has(link.b)) {
      this.setHover({ kind: 'link', a: link.a, b: link.b, lines: linkTipLines(link), x: p.x, y: p.y });
      return;
    }
    this.setHover(null);
  }

  private setHover(target: HoverTarget | null): void {
    const key = target === null ? null : target.kind === 'room' ? `room:${target.id}` : `link:${target.a}|${target.b}`;
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.drawHover();
    this.handlers.onHover?.(target);
  }

  /** Pointer cursor over what can be clicked, and the corridor of a room the player can move to lit up (a persistent layer: no redraw). */
  private drawHover(): void {
    const g = this.hoverLayer;
    if (g === null) return;
    g.clear();
    const maze = this.snapshot?.maze;
    const key = this.hoverKey;
    let clickable = false;
    if (maze !== undefined && key !== null && key.startsWith('room:')) {
      const id = key.slice(5);
      const room = maze.rooms.get(id);
      if (room !== undefined && this.reachable.has(id)) {
        clickable = true;
        const via = this.reachable.get(id) ?? null;
        const rect = this.rectOf(room.rect);
        g.lineStyle(2, num(colors['accent-hover']), 1);
        g.strokeRect(rect.x - 2, rect.y - 2, rect.width + 4, rect.height + 4);
        if (via !== null) {
          const link = maze.links.find((l) => (l.a === via.from && l.b === via.to) || (l.a === via.to && l.b === via.from));
          if (link !== undefined && !link.route.tunnel) {
            g.fillStyle(num(colors['accent-hover']), 0.35);
            for (const cell of link.route.cells) g.fillRect(cell.c * TILE, cell.r * TILE, TILE, TILE);
          }
        }
      }
    } else if (key !== null) clickable = true; // a route can be selected
    this.input.setDefaultCursor(clickable ? 'pointer' : 'default');
  }

  /** The rooms the player can move to now pulse gently (a steady outline under reduced motion). */
  private drawReachable(maze: Maze): void {
    for (const id of this.reachable.keys()) {
      const room = maze.rooms.get(id);
      if (room === undefined) continue;
      const rect = this.rectOf(room.rect);
      const g = this.keep(this.add.graphics());
      g.setDepth(8);
      g.lineStyle(2, num(colors['accent-hover']), 1);
      g.strokeRect(rect.x - 1, rect.y - 1, rect.width + 2, rect.height + 2);
      if (this.snapshot?.reducedMotion !== true) this.tweens.add({ targets: g, alpha: { from: REACHABLE_PULSE_ALPHA, to: 1 }, duration: REACHABLE_PULSE_MS, ease: EASE['sine-in-out'].phaser, yoyo: true, repeat: -1 });
    }
  }

  /** Every label of the routes, laid out together so that none overlaps another or a room; a label with no room left is a "+N" chip. */
  private drawLinkLabels(maze: Maze, linkVisible: (l: Link) => boolean): void {
    const cache = new Map<string, { w: number; h: number }>();
    const measure = (text: string): { w: number; h: number } => {
      let m = cache.get(text);
      if (m === undefined) {
        const t = this.make.text({ x: 0, y: 0, text, style: { fontFamily: FONT, fontSize: `${LABEL_PX}px`, padding: { x: 2, y: 1 } }, add: false });
        m = { w: t.width, h: t.height };
        t.destroy();
        cache.set(text, m);
      }
      return m;
    };
    const items = linkLabelItems(maze, linkVisible, measure);
    const obstacles: Box[] = [...maze.rooms.values()].map((r) => ({ x: r.rect.c * TILE, y: r.rect.r * TILE, w: r.rect.w * TILE, h: r.rect.h * TILE }));
    const hidden = new Map<string, { x: number; y: number; n: number }>();
    for (const placement of layoutLabels(items, obstacles)) {
      const item = items.find((i) => i.id === placement.id) as (typeof items)[number];
      if (placement.box !== null) {
        const t = this.text(placement.box.x + placement.box.w / 2, placement.box.y + placement.box.h / 2, item.text, LABEL_PX, colors.text);
        t.setPadding(2, 1, 2, 1).setBackgroundColor(colors.surface).setDepth(7);
      } else {
        const key = `${item.anchor.x},${item.anchor.y}`;
        const h = hidden.get(key) ?? { x: item.anchor.x, y: item.anchor.y, n: 0 };
        h.n += 1;
        hidden.set(key, h);
      }
    }
    for (const h of hidden.values()) this.text(h.x, h.y - 9, `+${h.n}`, LABEL_PX - 1, colors.text).setPadding(2, 1, 2, 1).setBackgroundColor(colors.surface).setDepth(7);
  }
  private click(wx: number, wy: number): void {
    const c = Math.floor(wx / TILE);
    const r = Math.floor(wy / TILE);
    const room = this.roomAt.get(cellKey(c, r));
    if (room !== undefined) {
      this.handlers.onRoom(room);
      return;
    }
    const link = this.linkAt.get(cellKey(c, r));
    if (link !== undefined) this.handlers.onRoute(link.a, link.b, { c, r });
  }

  private clearDynamic(): void {
    for (const o of this.dynamicObjects) {
      this.tweens.killTweensOf(o);
      o.destroy();
    }
    this.dynamicObjects = [];
  }
  private keep<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.dynamicObjects.push(o);
    return o;
  }

  /**
   * Camera. A maze that fits the canvas at a readable zoom (1.5x or more) is shown whole. A larger one is never shown as
   * a small map: while choosing an entry point the camera is fitted to the entry points (at least 1.5x, centred on the one
   * the keyboard has focused when they do not all fit), and once the run starts it follows the player's room at 2x.
   * Zoom changes only when the mode, the map or the canvas size changes, so the wheel and dragging keep working.
   */
  private fit(maze: Maze, run: Run, focusRoom: string | null): void {
    const READABLE = 1.5;
    const w = maze.width * TILE;
    const h = maze.height * TILE;
    const sw = this.scale.width;
    const sh = this.scale.height;
    const whole = Math.min(4, Math.max(0.25, Math.floor(Math.min(sw / w, sh / h) * 0.94 * 4) / 4));
    const mode: 'whole' | 'doors' | 'follow' = whole >= READABLE ? 'whole' : run.status === 'choosing' ? 'doors' : 'follow';
    // The entry points with some room around them.
    const entries = maze.entryPoints.map((id) => (maze.rooms.get(id) as Room).rect);
    const pad = 6;
    const c0 = Math.max(0, Math.min(...entries.map((r) => r.c)) - pad);
    const r0 = Math.max(0, Math.min(...entries.map((r) => r.r)) - pad);
    const c1 = Math.min(maze.width, Math.max(...entries.map((r) => r.c + r.w)) + pad);
    const r1 = Math.min(maze.height, Math.max(...entries.map((r) => r.r + r.h)) + pad);
    const boxW = Math.max(1, c1 - c0) * TILE;
    const boxH = Math.max(1, r1 - r0) * TILE;
    const boxFit = entries.length === 0 ? whole : Math.min(sw / boxW, sh / boxH);
    const doorZoom = Math.min(4, Math.max(READABLE, Math.floor(boxFit * 0.94 * 4) / 4));
    const boxFits = entries.length > 0 && boxW * doorZoom <= sw && boxH * doorZoom <= sh;
    const key = `${maze.width}x${maze.height}:${sw}x${sh}:${maze.phase}:${mode}`;
    const cam = this.cameras.main;
    if (key !== this.fitted) {
      this.fitted = key;
      this.lastFocus = null;
      cam.setZoom(mode === 'whole' ? whole : mode === 'doors' ? doorZoom : 2);
      if (mode === 'whole') cam.centerOn(w / 2, h / 2);
      else if (mode === 'doors' && boxFits) cam.centerOn(((c0 + c1) / 2) * TILE, ((r0 + r1) / 2) * TILE);
    }
    const target = mode === 'follow' || (mode === 'doors' && !boxFits) ? focusRoom : null;
    if (target !== null && target !== this.lastFocus) {
      const room = maze.rooms.get(target);
      if (room) {
        const c = centreOf(room.rect);
        this.moveCamera(c.c * TILE + TILE / 2, c.r * TILE + TILE / 2, this.lastFocus === null);
      }
      this.lastFocus = target;
    }
  }

  /** Follow the player: a smooth pan (finished at once by a settle), or a jump on the first view and under reduced motion. */
  private moveCamera(x: number, y: number, jump: boolean): void {
    const cam = this.cameras.main;
    if (jump || this.snapshot?.reducedMotion === true) {
      cam.centerOn(x, y);
      return;
    }
    const off = registerEffect(() => {
      cam.panEffect.reset();
      cam.centerOn(x, y);
    });
    cam.pan(x, y, CAMERA_FOLLOW_MS, EASE['sine-in-out'].phaser, true, (_cam: Phaser.Cameras.Scene2D.Camera, progress: number) => {
      if (progress >= 1) off();
    });
  }

  /** Show the whole maze (zoomed out to fit) until the camera mode changes. Used by the end-to-end tests. */
  viewAll(): void {
    const maze = this.snapshot?.maze;
    if (!maze) return;
    const cam = this.cameras.main;
    const w = maze.width * TILE;
    const h = maze.height * TILE;
    cam.setZoom(Math.min(4, Math.max(0.25, Math.min(this.scale.width / w, this.scale.height / h) * 0.94)));
    cam.centerOn(w / 2, h / 2);
    this.redraw();
  }

  private buildTilemap(maze: Maze): void {
    if (this.tilemapFor === maze.tiles && this.map !== null) return;
    this.map?.destroy();
    this.tilemapFor = maze.tiles;
    const map = this.make.tilemap({ data: tileData(maze.tiles), tileWidth: TILE, tileHeight: TILE });
    const tileset = map.addTilesetImage('tiles', 'tiny', TILE, TILE, 0, 0);
    if (tileset !== null) map.createLayer(0, tileset, 0, 0);
    this.map = map;
  }

  /** Size of a text as it would be drawn (used to fit names and labels). */
  private measureText(value: string, wrapWidth?: number): { width: number; height: number } {
    const t = this.make.text({ x: 0, y: 0, text: value, style: { fontFamily: FONT, fontSize: `${LABEL_PX}px`, align: 'center', wordWrap: wrapWidth === undefined ? undefined : { width: wrapWidth, useAdvancedWrap: true } }, add: false });
    const size = { width: t.width, height: t.height };
    t.destroy();
    return size;
  }

  private text(x: number, y: number, value: string, size: number, color: string, width?: number, breakWords = false): Phaser.GameObjects.Text {
    const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
    const t = this.add.text(x, y, value, {
      fontFamily: FONT,
      fontSize: `${size}px`,
      color,
      align: 'center',
      wordWrap: width === undefined ? undefined : { width, useAdvancedWrap: breakWords },
    });
    t.setResolution(Math.min(8, Math.max(1, Math.ceil(this.cameras.main.zoom * dpr))));
    t.setOrigin(0.5, 0.5);
    return this.keep(t);
  }

  private rectOf(rect: Rect): Phaser.Geom.Rectangle {
    return new Phaser.Geom.Rectangle(rect.c * TILE, rect.r * TILE, rect.w * TILE, rect.h * TILE);
  }

  private redraw(): void {
    const s = this.snapshot;
    if (s === null) return;
    const { maze, run } = s;
    this.buildTilemap(maze);
    this.fit(maze, run, run.path[run.path.length - 1] ?? s.focusEntry ?? maze.entryPoints[0] ?? null);
    this.clearDynamic();

    const seen = s.revealAll ? new Set(maze.rooms.keys()) : revealed(maze, run);
    this.seenRooms = seen;
    this.reachable.clear();
    if (run.status === 'choosing') for (const id of maze.entryPoints) this.reachable.set(id, null);
    else if (run.status === 'playing') for (const e of exitsOf(maze, run)) if (e.passable) this.reachable.set(e.corridor.to, e.corridor);
    const current = run.path[run.path.length - 1] ?? null;
    this.roomAt.clear();
    this.linkAt.clear();
    for (const room of maze.rooms.values()) {
      for (let r = room.rect.r; r < room.rect.r + room.rect.h; r++) for (let c = room.rect.c; c < room.rect.c + room.rect.w; c++) this.roomAt.set(cellKey(c, r), room.id);
    }
    for (const link of maze.links) if (!link.route.tunnel) for (const cell of link.route.cells) this.linkAt.set(cellKey(cell.c, cell.r), link);

    // Fog of war: cover everything that is not a revealed room or a route between two revealed rooms.
    const visible = new Set<number>();
    const mark = (c: number, r: number): void => {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) visible.add(cellKey(c + dc, r + dr));
    };
    for (const room of maze.rooms.values()) {
      if (!seen.has(room.id)) continue;
      for (let r = room.rect.r; r < room.rect.r + room.rect.h; r++) for (let c = room.rect.c; c < room.rect.c + room.rect.w; c++) mark(c, r);
    }
    // A corridor sealed by an approved fix shows through the fog (the player's own ward, as a lit lantern does); its rooms stay hidden.
    const warded = (l: Link): boolean => [l.ab, l.ba].some((c) => c !== null && c.state === 'warded');
    const linkVisible = (l: Link): boolean => (seen.has(l.a) && seen.has(l.b)) || warded(l);
    for (const link of maze.links) if (!link.route.tunnel && linkVisible(link)) for (const cell of link.route.cells) mark(cell.c, cell.r);
    const cover = this.keep(this.add.graphics());
    cover.setDepth(5);
    cover.fillStyle(num(colors.background), 1);
    for (let r = 0; r < maze.height; r++) {
      for (let c = 0; c < maze.width; c++) {
        const k = maze.tiles.kinds[r * maze.width + c];
        if (k !== 0 && !visible.has(cellKey(c, r))) cover.fillRect(c * TILE, r * TILE, TILE, TILE);
      }
    }

    // Route overlays and direction markers.
    for (const link of maze.links) if (linkVisible(link)) this.drawLink(link, run);
    this.drawLinkLabels(maze, linkVisible);

    // Rooms.
    for (const room of maze.rooms.values()) this.drawRoom(room, seen.has(room.id), s, current);
    this.drawReachable(maze);

    // The player's trail along the routes already walked, and the replay of the engine's top path.
    const trailPairs: [string, string][] = [];
    for (let i = 1; i < run.path.length; i++) trailPairs.push([run.path[i - 1] as string, run.path[i] as string]);
    this.drawTrail(maze, trailPairs, num(colors.accent), 0.55, 6);
    if (run.replay !== null && maze.replay !== null) {
      const steps = maze.replay.steps.slice(0, run.replay.index).filter((st) => st.from !== 'internet').map((st): [string, string] => [st.from, st.to]);
      this.drawTrail(maze, steps, num(colors['accent-hover']), 0.9, 7);
    }

    this.director.syncMarker(s);
    this.director.syncFog(s, seen);
    this.director.syncAmbient(s, seen);
    this.drawHover();
  }

  /** A rectangle outline made of short dashes. */
  private dashedRect(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number): void {
    const dash = 3;
    const gap = 3;
    for (let d = 0; d < w; d += dash + gap) {
      g.lineBetween(x + d, y, x + Math.min(w, d + dash), y);
      g.lineBetween(x + d, y + h, x + Math.min(w, d + dash), y + h);
    }
    for (let d = 0; d < h; d += dash + gap) {
      g.lineBetween(x, y + d, x, y + Math.min(h, d + dash));
      g.lineBetween(x + w, y + d, x + w, y + Math.min(h, d + dash));
    }
  }
  private drawTrail(maze: Maze, pairs: [string, string][], color: number, alpha: number, depth: number): void {
    const g = this.keep(this.add.graphics());
    g.setDepth(depth);
    g.fillStyle(color, alpha);
    for (const [from, to] of pairs) {
      const link = maze.links.find((l) => (l.a === from && l.b === to) || (l.a === to && l.b === from));
      if (!link || link.route.tunnel) continue;
      for (const cell of link.route.cells) g.fillRect(cell.c * TILE + 4, cell.r * TILE + 4, TILE - 8, TILE - 8);
    }
  }

  private drawLink(link: Link, run: Run): void {
    const g = this.keep(this.add.graphics());
    g.setDepth(3);
    const dirs = [link.ab, link.ba].filter((c): c is Corridor => c !== null);
    if (link.route.tunnel) {
      const { from, to } = link.route;
      g.lineStyle(2, num(colors['text-muted']), 0.9);
      const x1 = from.c * TILE + TILE / 2;
      const y1 = from.r * TILE + TILE / 2;
      const x2 = to.c * TILE + TILE / 2;
      const y2 = to.r * TILE + TILE / 2;
      const steps = Math.max(2, Math.floor(Math.hypot(x2 - x1, y2 - y1) / 8));
      for (let i = 0; i < steps; i += 2) g.lineBetween(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps, x1 + ((x2 - x1) * (i + 1)) / steps, y1 + ((y2 - y1) * (i + 1)) / steps);
      this.text((x1 + x2) / 2, (y1 + y2) / 2, 'tunnel', 6, colors.text);
      return;
    }
    const cells = link.route.cells;
    const tint = (color: number, alpha: number): void => {
      g.fillStyle(color, alpha);
      for (const cell of cells) g.fillRect(cell.c * TILE, cell.r * TILE, TILE, TILE);
    };
    const states = new Set(dirs.map((d) => d.state));
    if (dirs.some((d) => d.choke !== null)) tint(num(colors['choke-point']), 0.35);
    if (states.has('maybe')) {
      // A conditional corridor flickers; with reduced motion it is a steady dim overlay (the "maybe" tag says the same in text).
      const flicker = this.keep(this.add.graphics());
      flicker.setDepth(3);
      flicker.fillStyle(num(colors['text-muted']), 0.3);
      for (const cell of cells) flicker.fillRect(cell.c * TILE, cell.r * TILE, TILE, TILE);
      if (this.snapshot?.reducedMotion !== true) this.tweens.add({ targets: flicker, alpha: { from: 0.25, to: 1 }, duration: FLICKER_MS, yoyo: true, repeat: -1 });
    }
    // A corridor whose step is not logged is an invisible corridor: the floor shows through at INVISIBLE_CORRIDOR_ALPHA
    // (the background covers the rest), with a dashed outline; the tag text 'not logged' says the same in words.
    if (dirs.some((d) => d.logged === false)) {
      const veil = this.keep(this.add.graphics());
      veil.setDepth(3);
      veil.fillStyle(num(colors.background), 1 - INVISIBLE_CORRIDOR_ALPHA);
      for (const cell of cells) veil.fillRect(cell.c * TILE, cell.r * TILE, TILE, TILE);
      veil.lineStyle(1, num(colors['text-muted']), 0.9);
      for (const cell of cells) this.dashedRect(veil, cell.c * TILE, cell.r * TILE, TILE, TILE);
    }
    if (states.has('residual')) tint(num(colors['crown-jewel']), 0.25);
    if (states.has('new')) tint(num(nodeTypeStyles.data.fill), 0.25);
    if (dirs.length > 0 && dirs.every((d) => d.state === 'warded')) {
      tint(num(colors.critical), REMOVED_EDGE_OPACITY);
      // Bars across the sealed corridor (shown once the ward has landed).
      if (!dirs.some((d) => this.director.pendingWards.has(`${d.from}>${d.to}`))) {
        const bars = this.keep(this.add.graphics());
        bars.setDepth(5);
        bars.lineStyle(1, num(colors.critical), 1);
        for (const cell of cells) for (const dx of [4, 8, 12]) bars.lineBetween(cell.c * TILE + dx, cell.r * TILE + 2, cell.c * TILE + dx, cell.r * TILE + TILE - 2);
      }
    }

    // One arrow per direction (at one third and two thirds of the route). The tags are laid out afterwards, all links together
    // (layoutLabels), so that no two labels overlap.
    for (const d of linkDirections(link)) {
      const p = arrowPoint(cells, d.fraction);
      const arrow = this.keep(this.add.image(p.x, p.y, 'arrow'));
      arrow.setDepth(4);
      arrow.setRotation(d.forward ? p.angle : p.angle + Math.PI);
      arrow.setScale(0.8);
      if (d.corridor.state === 'warded' && !this.director.pendingWards.has(`${d.corridor.from}>${d.corridor.to}`)) this.keep(this.add.image(p.x, p.y, 'ward')).setDepth(6);
      if (d.corridor.state === 'new') this.keep(this.add.image(p.x, p.y - 7, 'plus')).setDepth(6);
      if (d.corridor.choke !== null) this.keep(this.add.image(p.x, p.y + 7, 'bridge-marker')).setDepth(6);
    }    void run;
  }

  /**
   * The decoy prop in its holder's room. Unlit and blind decoys are the dim sprite; a lit one is the bright sprite with a soft light
   * under it (DECOY_GLOW_ALPHA, DECOY_GLOW_RADIUS_TILES). Reduced motion swaps the sprite and the text only: the light does not pulse.
   * The tag says the state in words, so the sprite never carries it alone.
   */
  private drawDecoy(rect: Phaser.Geom.Rectangle, state: DecoyState): void {
    const x = rect.right - 9;
    const y = rect.bottom - 19;
    if (state === 'lit') {
      const glow = this.keep(this.add.graphics());
      glow.setDepth(7);
      glow.fillStyle(num(decoyNodeStyle.fill), DECOY_GLOW_ALPHA / 3);
      glow.fillCircle(x, y, DECOY_GLOW_RADIUS_TILES * TILE);
      glow.fillStyle(num(decoyNodeStyle.fill), DECOY_GLOW_ALPHA / 2);
      glow.fillCircle(x, y, (DECOY_GLOW_RADIUS_TILES * TILE) / 2);
      if (this.snapshot?.reducedMotion !== true) this.tweens.add({ targets: glow, alpha: { from: 0.6, to: 1 }, duration: FLICKER_MS, yoyo: true, repeat: -1 });
    }
    const lantern = this.keep(this.add.image(x, y, state === 'lit' ? 'lantern-lit' : 'lantern-unlit')).setDepth(8);
    // The flame of a lantern that is waiting flickers (a steady sprite under reduced motion).
    if (state === 'waiting' && this.snapshot?.reducedMotion !== true) this.tweens.add({ targets: lantern, alpha: { from: 0.65, to: 1 }, duration: FLICKER_MS, yoyo: true, repeat: -1, ease: EASE['sine-in-out'].phaser });
    this.text(x - 2, rect.bottom - 5, `${THEME.decoy.label} ${state}`, 5, state === 'lit' ? colors['crown-jewel'] : colors['text-muted']).setDepth(9);
  }

  private drawRoom(room: Room, seen: boolean, s: Snapshot, current: string | null): void {
    const rect = this.rectOf(room.rect);
    const g = this.keep(this.add.graphics());
    g.setDepth(4);
    if (!seen) {
      g.fillStyle(num(colors.surface), 0.96);
      g.fillRectShape(rect);
      this.text(rect.centerX, rect.centerY, '?', 16, colors['text-muted']).setDepth(8);
      // A lit decoy shows through the fog (a light in the dark); what is revealed stays as it was.
      for (const decoy of s.maze.decoys) if (decoy.room === room.id && decoyState(s.maze, s.run, decoy) === 'lit') this.drawDecoy(rect, 'lit');
      return;
    }
    const fill = room.isCrownJewel ? colors['crown-jewel'] : nodeTypeStyles[room.type].fill;
    g.fillStyle(num(fill), 0.3);
    g.fillRectShape(rect);
    g.lineStyle(room.isEntryPoint ? 2 : 1, room.isEntryPoint ? num(colors.critical) : num(fill), 1);
    g.strokeRectShape(rect);
    // The name wraps to at most two lines; one that does not fit ends with an ellipsis (the full name is in the hover tip).
    const wrap = rect.width - 8;
    const lineHeight = this.measureText('Ag', wrap).height;
    const { text: label } = fitText(room.name, (candidate) => this.measureText(candidate, wrap).height <= lineHeight * 2 + 1);
    this.text(rect.centerX, rect.centerY - 2, label, LABEL_PX, colors.text, wrap, true).setPadding(2, 1, 2, 1).setBackgroundColor(colors.surface).setDepth(8);
    this.text(rect.centerX, rect.bottom - 7, room.type, LABEL_PX, colors.text).setPadding(3, 1, 3, 1).setBackgroundColor(colors.surface).setDepth(8);
    if (room.isEntryPoint) this.keep(this.add.image(rect.left + 8, rect.top + 8, 'door')).setDepth(8);
    if (room.isCrownJewel) this.keep(this.add.image(rect.right - 8, rect.top + 8, 'pumpkin')).setDepth(8);
    if (room.state === 'sealed') {
      this.keep(this.add.image(rect.centerX, rect.top + 8, 'ward')).setDepth(8);
      this.text(rect.centerX, rect.top + 8, 'sealed', 6, colors.critical).setDepth(9).setX(rect.centerX + 14);
    }
    for (const decoy of s.maze.decoys) if (decoy.room === room.id) this.drawDecoy(rect, decoyState(s.maze, s.run, decoy));
    const selected = s.selection?.kind === 'node' && s.selection.id === room.id;
    if (selected || room.id === s.focusEntry || room.id === current) {
      g.lineStyle(room.id === current ? 3 : 2, num(selected || room.id === current ? colors.accent : colors['accent-hover']), 1);
      g.strokeRect(rect.x - 2, rect.y - 2, rect.width + 4, rect.height + 4);
    }
    void ICON_SIZE;
    void shade;
  }
}
