/**
 * The Phaser scene: draws a Maze and a Run. It holds no game rules. It reads Model state (rooms, corridors, routes,
 * tile map, run) from the snapshot and turns pointer input into callbacks. Colours come from the design tokens.
 */
import * as Phaser from 'phaser';
import { BLAST_OPACITY, colors, decoyNodeStyle, nodeTypeStyles, REMOVED_EDGE_OPACITY } from '../../analyst/tokens';
import { TILESHEET_URL } from '../assets';
import { DECOY_GLOW_ALPHA, DECOY_GLOW_RADIUS_TILES, INVISIBLE_CORRIDOR_ALPHA } from '../model/constants';
import { decoyState } from '../model/decoys';
import { centreOf } from '../model/grid';
import { markerAlpha } from '../model/marker';
import { revealed } from '../model/reveal';
import type { Cell, Corridor, DecoyState, Link, Maze, Rect, Room, Run } from '../model/types';
import { THEME } from '../theme';
import { FLICKER_MS } from './motion';
import { hexToNumber, ICON_SIZE, makeTextures, shade } from './textures';
import { PLAYER_FRAME, tileData } from './tilemap';

const TILE = 16;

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

export interface SceneHandlers {
  onRoom: (id: string) => void;
  onRoute: (a: string, b: string, cell: Cell) => void;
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
  /** Alpha of the player marker as last drawn: the end-to-end tests read it. */
  markerAlphaDrawn = 1;
  private roomAt = new Map<number, string>();
  private linkAt = new Map<number, Link>();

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
    this.cameras.main.setBackgroundColor(num(colors.background));
    this.input.on('wheel', (_p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      const cam = this.cameras.main;
      cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.9 : 1.1), 0.25, 8));
      this.redraw();
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.drag = { active: true, moved: false, x: p.x, y: p.y };
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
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
    this.scale.on('resize', () => {
      this.fitted = '';
      this.redraw();
    });
    this.ready = true;
    this.redraw();
    this.handlers.onReady?.();
  }

  setSnapshot(snapshot: Snapshot): void {
    this.snapshot = snapshot;
    if (this.ready) this.redraw();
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
    this.tweens.killAll();
    for (const o of this.dynamicObjects) o.destroy();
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
        cam.centerOn(c.c * TILE + TILE / 2, c.r * TILE + TILE / 2);
      }
      this.lastFocus = target;
    }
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

  private text(x: number, y: number, value: string, size: number, color: string, width?: number): Phaser.GameObjects.Text {
    const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
    const t = this.add.text(x, y, value, {
      fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      fontSize: `${size}px`,
      color,
      align: 'center',
      wordWrap: width === undefined ? undefined : { width },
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
    const linkVisible = (l: Link): boolean => seen.has(l.a) && seen.has(l.b);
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

    // Rooms.
    for (const room of maze.rooms.values()) this.drawRoom(room, seen.has(room.id), s, current);

    // The player's trail along the routes already walked, and the replay of the engine's top path.
    const trailPairs: [string, string][] = [];
    for (let i = 1; i < run.path.length; i++) trailPairs.push([run.path[i - 1] as string, run.path[i] as string]);
    this.drawTrail(maze, trailPairs, num(colors.accent), 0.55, 6);
    if (run.replay !== null && maze.replay !== null) {
      const steps = maze.replay.steps.slice(0, run.replay.index).filter((st) => st.from !== 'internet').map((st): [string, string] => [st.from, st.to]);
      this.drawTrail(maze, steps, num(colors['accent-hover']), 0.9, 7);
    }

    this.markerAlphaDrawn = 1;
    if (current !== null) {
      const room = maze.rooms.get(current);
      if (room) {
        const c = centreOf(room.rect);
        const marker = this.keep(this.add.sprite(c.c * TILE + TILE / 2, (room.rect.r + 1) * TILE + TILE / 2, 'tiny', PLAYER_FRAME));
        marker.setDepth(9);
        this.markerAlphaDrawn = markerAlpha(maze, run);
        marker.setAlpha(this.markerAlphaDrawn);
      }
    }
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

  private routeTag(c: Corridor): string[] {
    const tags: string[] = [];
    if (c.state === 'maybe') tags.push(THEME.conditionalEdge.label);
    if (c.state === 'warded') tags.push(THEME.fixApplied.label);
    if (c.logged === false) tags.push(THEME.unloggedCorridor.label);
    if (c.state === 'residual') tags.push('residual');
    if (c.state === 'new') tags.push('new after fix');
    if (c.choke !== null) tags.push(`${THEME.chokePoint.label}: ${c.choke.label}`);
    return tags;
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
    if (dirs.length > 0 && dirs.every((d) => d.state === 'warded')) tint(num(colors.critical), REMOVED_EDGE_OPACITY);

    // One arrow per direction (at one third and two thirds of the route) with its tags beside it.
    const at = (fraction: number): { x: number; y: number; angle: number } => {
      // Short routes (two or three cells) still get a marker: neighbours are clamped to the ends of the route.
      const i = Math.max(0, Math.min(cells.length - 1, Math.floor((cells.length - 1) * fraction)));
      const a = cells[Math.max(0, i - 1)] as Cell;
      const b = cells[Math.min(cells.length - 1, i + 1)] as Cell;
      const m = cells[i] as Cell;
      return { x: m.c * TILE + TILE / 2, y: m.r * TILE + TILE / 2, angle: Math.atan2(b.r - a.r, b.c - a.c) };
    };
    const place = (corridor: Corridor, fraction: number, forward: boolean): void => {
      const p = at(fraction);
      const arrow = this.keep(this.add.image(p.x, p.y, 'arrow'));
      arrow.setDepth(4);
      arrow.setRotation(forward ? p.angle : p.angle + Math.PI);
      arrow.setScale(0.8);
      if (corridor.state === 'warded') this.keep(this.add.image(p.x, p.y, 'ward')).setDepth(6);
      if (corridor.state === 'new') this.keep(this.add.image(p.x, p.y - 7, 'plus')).setDepth(6);
      if (corridor.choke !== null) this.keep(this.add.image(p.x, p.y + 7, 'bridge-marker')).setDepth(6);
      const tags = this.routeTag(corridor);
      if (tags.length > 0) {
        const t = this.text(p.x, p.y - 12, tags.join(' / '), 6, colors.text);
        t.setDepth(7);
        t.setBackgroundColor(colors.surface);
      }
    };
    const forward = link.ab;
    const backward = link.ba;
    if (forward !== null && backward !== null) {
      place(forward, 0.33, true);
      place(backward, 0.67, false);
    } else if (forward !== null) place(forward, 0.5, true);
    else if (backward !== null) place(backward, 0.5, false);
    void run;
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
    this.keep(this.add.image(x, y, state === 'lit' ? 'lantern-lit' : 'lantern-unlit')).setDepth(8);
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
    const label = room.name.length > 26 ? `${room.name.slice(0, 25)}...` : room.name;
    this.text(rect.centerX, rect.centerY - 4, label, 7, colors.text, rect.width - 8).setDepth(8);
    this.text(rect.centerX, rect.bottom - 6, room.type, 6, colors['text-muted']).setDepth(8);
    if (room.isEntryPoint) this.keep(this.add.image(rect.left + 8, rect.top + 8, 'door')).setDepth(8);
    if (room.isCrownJewel) this.keep(this.add.image(rect.right - 8, rect.top + 8, 'pumpkin')).setDepth(8);
    if (room.state === 'sealed') {
      this.keep(this.add.image(rect.centerX, rect.top + 8, 'ward')).setDepth(8);
      this.text(rect.centerX, rect.top + 8, 'sealed', 6, colors.critical).setDepth(9).setX(rect.centerX + 14);
    }
    for (const decoy of s.maze.decoys) if (decoy.room === room.id) this.drawDecoy(rect, decoyState(s.maze, s.run, decoy));
    const hop = s.blastHops?.get(room.id);
    if (hop !== undefined) {
      const opacity = BLAST_OPACITY[Math.min(3, hop) as 1 | 2 | 3];
      g.fillStyle(num(colors.blast), opacity);
      g.fillRectShape(rect);
      this.text(rect.left + 14, rect.bottom - 12, `hop ${hop}`, 6, colors.text).setDepth(9);
    }
    const selected = s.selection?.kind === 'node' && s.selection.id === room.id;
    if (selected || room.id === s.focusEntry || room.id === current) {
      g.lineStyle(room.id === current ? 3 : 2, num(selected || room.id === current ? colors.accent : colors['accent-hover']), 1);
      g.strokeRect(rect.x - 2, rect.y - 2, rect.width + 4, rect.height + 4);
    }
    void ICON_SIZE;
    void shade;
  }
}
