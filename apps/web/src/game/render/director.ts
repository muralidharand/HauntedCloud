/**
 * The effects layer: everything that moves for show. It reads Model state (through the scene's snapshot) and plays the motion events
 * of `events.ts`; it never writes Model state. Every effect has an end state that equals what `MazeScene.redraw` draws, and every
 * running effect is registered with `settleAll()`, so a key press or click finishes it at once and input is never blocked.
 * Under reduced motion each effect is skipped (the end state is set at once). All durations come from `motion.ts`.
 */
import * as Phaser from 'phaser';
import { colors, BLAST_OPACITY, nodeTypeStyles } from '../../analyst/tokens';
import { markerAlpha } from '../model/marker';
import type { Maze } from '../model/types';
import type { MotionEvent } from './events';
import {
  ALARM_PULSE_MS, BOB_MS, BOB_PX, CONFETTI_MS, CONFETTI_PARTICLES, DISSOLVE_MS, EASE, FOG_FADE_MS, FOG_RING_MS, IGNITE_MS, MOVE_EASE,
  MOVE_TWEEN_MS, PARTICLE_CAP, POP_MS, PUFF_MS, PUFF_PARTICLES, SCREEN_SHAKE_MS, SCREEN_SHAKE_PX, SHAKE_MS, SHAKE_PX, TRAIL_PARTICLES, WARD_DROP_MS,
  WARD_GLOW_MS, WIN_BOUNCE_MS, flashGate, registerEffect, AMBIENT_FOG_ALPHA, AMBIENT_FOG_MS, AMBIENT_FOG_PARTICLES, TORCH_FLICKER_MS, TORCH_MAX,
} from './motion';
import { pointAt, type Pt } from './path';
import { hexToNumber } from './textures';
import { PLAYER_FRAME } from './tilemap';
import type { Snapshot } from './MazeScene';

const num = (hex: string): number => hexToNumber(hex);
const TILE = 16;

/** What the scene gives the director (kept small so the director has no knowledge of drawing). */
export interface DirectorHost {
  scene: Phaser.Scene;
  snapshot(): Snapshot | null;
  /** Where the marker rests in a room (world px), or null. */
  restPoint(room: string): Pt | null;
  /** Points of the walk from one room to another along their corridor's tile route (world px, resting spots included). */
  routePoints(from: string, to: string, maze: Maze): Pt[];
  /** The tile cells (world px, centres) of a link between two rooms, in walking order, or []. */
  routeCells(from: string, to: string, maze: Maze): Pt[];
  /** Centre of the arrow of a corridor (where its ward and labels sit), or null. */
  wardPoint(from: string, to: string, maze: Maze): Pt | null;
  /** The room rectangle in world px. */
  roomRect(room: string, maze: Maze): Phaser.Geom.Rectangle | null;
  /** Move the camera so a point is in view (a smooth pan, or a jump under reduced motion). */
  showPoint(p: Pt): void;
  /** Redraw the static state (used when an effect that hid part of it ends). */
  redraw(): void;
  /** Effects that belong to the page (a key flying to the HUD, the cursed-key flash, a toast). */
  emit(effect: PageEffect): void;
}

export type PageEffect =
  | { type: 'key'; kind: 'skeleton' | 'cursed'; room: string }
  | { type: 'flash' }
  | { type: 'toast'; text: string }
  /** A sound cue (played only when the player has turned sound on). */
  | { type: 'sound'; name: 'footstep' | 'key' | 'ward' | 'alarm' };

export class Director {
  private marker: Phaser.GameObjects.Sprite;
  private ghost: Phaser.GameObjects.Sprite;
  private puff: Phaser.GameObjects.Particles.ParticleEmitter;
  private confetti: Phaser.GameObjects.Particles.ParticleEmitter;
  private trail: Phaser.GameObjects.Particles.ParticleEmitter;
  /** Ambient (atmosphere only, game-design.md Rule zero exception): drifting fog and wall torches. */
  private ambientFog: Phaser.GameObjects.Particles.ParticleEmitter;
  private ambientFor: Maze | null = null;
  private torches = new Map<string, Phaser.GameObjects.Image>();
  private fog = new Map<string, { hop: number; gfx: Phaser.GameObjects.Graphics; label: Phaser.GameObjects.Text }>();
  private fogMaze: Maze | null = null;
  /** Corridors (`from>to`) whose ward and bars are being animated: the scene leaves them out until the effect ends. */
  readonly pendingWards = new Set<string>();
  private walking = false;
  private temps = new Set<Phaser.GameObjects.GameObject>();

  constructor(private host: DirectorHost) {
    const scene = host.scene;
    this.marker = scene.add.sprite(0, 0, 'tiny', PLAYER_FRAME).setDepth(9).setVisible(false);
    this.ghost = scene.add.sprite(0, 0, 'ghost').setDepth(10).setVisible(false);
    // The particle budget (`PARTICLE_CAP`) is shared: puffs, the confetti burst and the ghost's trail.
    const puffCap = 16;
    const trailCap = TRAIL_PARTICLES;
    const confettiCap = Math.min(CONFETTI_PARTICLES, PARTICLE_CAP - puffCap - trailCap - AMBIENT_FOG_PARTICLES);
    this.puff = scene.add.particles(0, 0, 'dot', { emitting: false, lifespan: PUFF_MS, speed: { min: 12, max: 34 }, scale: { start: 0.5, end: 0 }, alpha: { start: 0.7, end: 0 }, tint: num(colors['text-muted']), maxAliveParticles: puffCap }).setDepth(9);
    this.confetti = scene.add.particles(0, 0, 'dot', {
      emitting: false, lifespan: CONFETTI_MS, speed: { min: 50, max: 150 }, angle: { min: 200, max: 340 }, gravityY: 220, scale: { start: 0.45, end: 0.15 }, alpha: { start: 1, end: 0 }, rotate: { min: 0, max: 360 },
      tint: [num(colors['crown-jewel']), num(colors.accent), num(colors['accent-hover']), num(nodeTypeStyles.data.fill), num(colors.critical)], maxAliveParticles: confettiCap,
    }).setDepth(11);
    // A soft round puff for the ambient fog (a canvas gradient, so it stays smooth when scaled; pixel-art filtering would make blocks).
    if (!scene.textures.exists('fog-puff')) {
      const tex = scene.textures.createCanvas('fog-puff', 64, 64);
      const ctx = tex?.getContext();
      if (tex && ctx) {
        const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 64, 64);
        tex.setFilter(Phaser.Textures.FilterMode.LINEAR);
        tex.refresh();
      }
    }
    this.ambientFog = scene.add.particles(0, 0, 'fog-puff', {
      emitting: false, lifespan: AMBIENT_FOG_MS, frequency: AMBIENT_FOG_MS / AMBIENT_FOG_PARTICLES, speedX: { min: 3, max: 8 }, speedY: { min: -2, max: 2 },
      scale: { start: 1.2, end: 2 }, alpha: { start: AMBIENT_FOG_ALPHA, end: 0 }, tint: num(colors['text-muted']), maxAliveParticles: AMBIENT_FOG_PARTICLES,
    }).setDepth(5.5);
    this.trail = scene.add.particles(0, 0, 'dot', { emitting: false, lifespan: 500, frequency: 70, speed: { min: 2, max: 8 }, scale: { start: 0.35, end: 0 }, alpha: { start: 0.6, end: 0 }, tint: num(colors.accent), maxAliveParticles: trailCap }).setDepth(9);
  }

  private reduced(): boolean {
    return this.host.snapshot()?.reducedMotion === true;
  }

  /** Run a tween that is registered with the settle registry. `final` sets the end state; it runs once, however the effect ends. */
  private tween(config: Phaser.Types.Tweens.TweenBuilderConfig, final: () => void): void {
    let done = false;
    let t: Phaser.Tweens.Tween | null = null;
    const complete = (): void => {
      if (done) return;
      done = true;
      off();
      t?.stop();
      final();
    };
    const off = registerEffect(complete);
    t = this.host.scene.tweens.add({ ...config, onComplete: complete });
  }

  private temp<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.temps.add(o);
    o.once('destroy', () => this.temps.delete(o));
    return o;
  }

  // --- The marker -----------------------------------------------------------------------------------------------------
  /** After each redraw: put the marker at rest in the player's room (unless it is walking there), with the Model's alpha. */
  syncMarker(snapshot: Snapshot): void {
    const { maze, run } = snapshot;
    const room = run.path[run.path.length - 1];
    const rest = room === undefined ? null : this.host.restPoint(room);
    if (rest === null) {
      this.marker.setVisible(false);
      return;
    }
    this.marker.setVisible(true);
    this.marker.setAlpha(markerAlpha(maze, run));
    if (!this.walking) this.marker.setPosition(rest.x, rest.y);
  }

  /** The alpha the marker was last given (the tests read it). */
  get markerAlphaDrawn(): number {
    return this.marker.visible ? this.marker.alpha : 1;
  }

  private walk(sprite: Phaser.GameObjects.Sprite, points: Pt[], ms: number, done?: () => void): void {
    const end = points[points.length - 1];
    if (end === undefined) return;
    if (this.reduced() || points.length < 2) {
      sprite.setPosition(end.x, end.y);
      done?.();
      return;
    }
    const progress = { t: 0 };
    if (sprite === this.marker) this.walking = true;
    this.tween(
      { targets: progress, t: 1, duration: ms, ease: EASE[MOVE_EASE].phaser, onUpdate: () => { const p = pointAt(points, progress.t); sprite.setPosition(p.x, p.y); } },
      () => {
        sprite.setPosition(end.x, end.y);
        if (sprite === this.marker) this.walking = false;
        done?.();
      },
    );
  }

  private puffAt(p: Pt): void {
    if (this.reduced()) return;
    this.puff.explode(PUFF_PARTICLES, p.x, p.y + 4);
  }

  // --- Events ---------------------------------------------------------------------------------------------------------
  play(events: readonly MotionEvent[], prev: Snapshot | null, next: Snapshot): void {
    const { maze } = next;
    for (const e of events) {
      switch (e.type) {
        case 'entered': {
          const p = this.host.restPoint(e.room);
          if (p !== null) {
            this.marker.setPosition(p.x, p.y);
            this.puffAt(p);
            this.fadeIn(this.marker, next);
          }
          break;
        }
        case 'moved': {
          this.host.emit({ type: 'sound', name: 'footstep' });
          const points = this.host.routePoints(e.from, e.to, maze);
          const last = points[points.length - 1];
          this.walk(this.marker, points, MOVE_TWEEN_MS, () => last && this.puffAt(last));
          break;
        }
        case 'blocked': {
          this.shake(this.marker);
          if (e.ward !== null) {
            this.host.emit({ type: 'sound', name: 'ward' });
            this.wardGlow(e.ward, maze);
          }
          break;
        }
        case 'revealed':
          this.fadeRevealed(e.rooms, maze);
          break;
        case 'keyGranted':
          this.host.emit({ type: 'key', kind: e.kind, room: e.room });
          this.host.emit({ type: 'sound', name: 'key' });
          if (e.kind === 'cursed') {
            this.host.emit({ type: 'toast', text: 'Privilege escalation: a normal token became admin.' });
            if (!this.reduced() && flashGate.request()) {
              this.host.emit({ type: 'flash' });
              const cam = this.host.scene.cameras.main;
              cam.shake(SCREEN_SHAKE_MS, SCREEN_SHAKE_PX / Math.max(1, cam.width));
            }
          }
          break;
        case 'won':
          this.win(e.room, maze);
          break;
        case 'fixApplied':
          if (e.wards.length > 0) this.host.emit({ type: 'sound', name: 'ward' });
          this.fixApplied(e.wards, prev, next);
          break;
        case 'fixReset':
          this.fixReset(e.wards, prev);
          break;
        case 'replayStep':
          this.replayStep(e.from, e.to, maze, next);
          break;
        case 'replayEnded':
          this.stopGhost();
          break;
        case 'lanternLit':
          if (e.alarmAtStep !== null) this.host.emit({ type: 'sound', name: 'alarm' });
          this.ignite(e.room, e.alarmAtStep, maze);
          break;
      }
    }
  }

  private fadeIn(o: Phaser.GameObjects.Sprite, snapshot: Snapshot): void {
    if (this.reduced()) return;
    const to = markerAlpha(snapshot.maze, snapshot.run);
    o.setAlpha(0);
    this.tween({ targets: o, alpha: to, duration: POP_MS }, () => o.setAlpha(to));
  }

  private shake(o: Phaser.GameObjects.Sprite): void {
    if (this.reduced()) return;
    const x = o.x;
    this.tween({ targets: o, x: x + SHAKE_PX, duration: SHAKE_MS / 4, yoyo: true, repeat: 1, ease: 'Sine.easeInOut' }, () => o.setX(x));
  }

  private wardGlow(ward: { from: string; to: string }, maze: Maze): void {
    if (this.reduced()) return;
    const p = this.host.wardPoint(ward.from, ward.to, maze);
    if (p === null) return;
    const g = this.temp(this.host.scene.add.graphics().setDepth(10));
    g.fillStyle(num(colors.text), 0.55);
    g.fillCircle(p.x, p.y, 9);
    g.setAlpha(0);
    this.tween({ targets: g, alpha: 1, duration: WARD_GLOW_MS / 2, yoyo: true }, () => g.destroy());
  }

  private fadeRevealed(rooms: readonly string[], maze: Maze): void {
    if (this.reduced()) return;
    for (const id of rooms) {
      const r = this.host.roomRect(id, maze);
      if (r === null) continue;
      const cover = this.temp(this.host.scene.add.graphics().setDepth(12));
      cover.fillStyle(num(colors.surface), 0.96);
      cover.fillRectShape(r);
      const q = this.temp(this.host.scene.add.text(r.centerX, r.centerY, '?', { fontSize: '16px', color: colors['text-muted'] }).setOrigin(0.5).setDepth(13));
      this.tween({ targets: [cover, q], alpha: 0, duration: FOG_FADE_MS }, () => {
        cover.destroy();
        q.destroy();
      });
    }
  }

  // --- Win ------------------------------------------------------------------------------------------------------------
  private win(room: string, maze: Maze): void {
    const r = this.host.roomRect(room, maze);
    if (r === null || this.reduced()) return;
    const x = r.right - 8;
    const y = r.top + 8;
    const pumpkin = this.temp(this.host.scene.add.sprite(x, y, 'pumpkin').setDepth(12));
    this.tween({ targets: pumpkin, y: y - 9, scale: 1.5, duration: WIN_BOUNCE_MS / 2, yoyo: true, ease: EASE['back-out'].phaser }, () => pumpkin.destroy());
    if (flashGate.request()) this.confetti.explode(Math.min(CONFETTI_PARTICLES, 40), x, y);
  }

  // --- The ghost (Watch the ghost) --------------------------------------------------------------------------------------
  private replayStep(from: string, to: string, maze: Maze, snapshot: Snapshot): void {
    const dest = this.host.restPoint(to);
    if (dest === null) return;
    const alpha = markerAlpha(maze, snapshot.run);
    const first = !this.ghost.visible;
    this.ghost.setVisible(true).setAlpha(alpha);
    if (!this.reduced() && first) {
      this.bob();
      this.trail.startFollow(this.ghost);
      this.trail.start();
    }
    if (first || from === 'internet' || this.host.restPoint(from) === null) this.ghost.setPosition(dest.x + 10, dest.y - 4);
    else this.walk(this.ghost, this.host.routePoints(from, to, maze).map((p, i, a) => (i === a.length - 1 ? { x: p.x + 10, y: p.y - 4 } : p)), MOVE_TWEEN_MS);
    if (this.reduced()) this.ghost.setPosition(dest.x + 10, dest.y - 4);
    this.lightCorridor(from, to, maze);
  }

  private bob(): void {
    const base = this.ghost.originY;
    this.host.scene.tweens.add({ targets: this.ghost, originY: base + BOB_PX / 12, duration: BOB_MS, yoyo: true, repeat: -1, ease: EASE['sine-in-out'].phaser });
  }

  private lightCorridor(from: string, to: string, maze: Maze): void {
    if (this.reduced()) return;
    const cells = this.host.routeCells(from, to, maze);
    if (cells.length === 0) return;
    const g = this.temp(this.host.scene.add.graphics().setDepth(7));
    g.fillStyle(num(colors['accent-hover']), 0.9);
    for (const c of cells) g.fillRect(c.x - TILE / 2, c.y - TILE / 2, TILE, TILE);
    this.tween({ targets: g, alpha: 0, duration: DISSOLVE_MS * 2 }, () => g.destroy());
  }

  stopGhost(): void {
    this.host.scene.tweens.killTweensOf(this.ghost);
    this.trail.stop();
    this.trail.stopFollow();
    this.ghost.setVisible(false);
  }

  // --- The lantern -----------------------------------------------------------------------------------------------------
  private ignite(room: string, alarmAtStep: number | null, maze: Maze): void {
    const r = this.host.roomRect(room, maze);
    if (r === null || this.reduced()) return;
    const x = r.right - 9;
    const y = r.bottom - 19;
    const glow = this.temp(this.host.scene.add.graphics().setDepth(12));
    glow.fillStyle(num(colors['crown-jewel']), 0.55);
    glow.fillCircle(x, y, 2 * TILE);
    glow.setAlpha(0).setScale(1);
    this.tween({ targets: glow, alpha: 1, duration: IGNITE_MS / 2, yoyo: true }, () => glow.destroy());
    if (alarmAtStep === null) return;
    let pulses = 0;
    const pulse = (): void => {
      if (pulses >= 2 || !flashGate.request()) return;
      pulses++;
      const text = this.temp(this.host.scene.add.text(x - 14, y - 22, 'ALARM', { fontSize: '8px', fontStyle: 'bold', color: colors.critical, backgroundColor: colors.surface, padding: { x: 2, y: 1 } }).setOrigin(0.5).setDepth(13));
      this.tween({ targets: text, scale: 1.6, alpha: 0, duration: ALARM_PULSE_MS }, () => {
        text.destroy();
        pulse();
      });
    };
    pulse();
  }

  // --- Red fog ---------------------------------------------------------------------------------------------------------
  /** Keep the red fog overlays in step with the Model's blast radius; a new ring spreads in after the ring before it. */
  syncFog(snapshot: Snapshot, seen: ReadonlySet<string>): void {
    const { maze, blastHops } = snapshot;
    if (this.fogMaze !== maze) {
      for (const f of this.fog.values()) {
        f.gfx.destroy();
        f.label.destroy();
      }
      this.fog.clear();
      this.fogMaze = maze;
    }
    const want = new Map<string, number>();
    if (blastHops !== null) for (const id of seen) { const hop = blastHops.get(id); if (hop !== undefined && maze.rooms.has(id)) want.set(id, hop); }
    for (const [id, f] of [...this.fog]) {
      if (want.get(id) !== f.hop) {
        f.gfx.destroy();
        f.label.destroy();
        this.fog.delete(id);
      }
    }
    for (const [id, hop] of want) {
      if (this.fog.has(id)) continue;
      const r = this.host.roomRect(id, maze);
      if (r === null) continue;
      const gfx = this.host.scene.add.graphics().setDepth(4.5);
      gfx.fillStyle(num(colors.blast), BLAST_OPACITY[Math.min(3, hop) as 1 | 2 | 3]);
      gfx.fillRectShape(r);
      const label = this.host.scene.add.text(r.left + 14, r.bottom - 12, `hop ${hop}`, { fontFamily: 'ui-sans-serif, system-ui, sans-serif', fontSize: '8px', color: colors.text, backgroundColor: colors.surface, padding: { x: 2, y: 1 } }).setOrigin(0.5).setDepth(9);
      this.fog.set(id, { hop, gfx, label });
      if (this.reduced()) continue;
      const delay = Math.max(0, hop - 1) * FOG_RING_MS;
      gfx.setAlpha(0);
      label.setScale(0);
      const show = (): void => {
        gfx.setAlpha(1);
        label.setScale(1);
      };
      const off = registerEffect(() => {
        this.host.scene.tweens.killTweensOf([gfx, label]);
        show();
      });
      this.host.scene.tweens.add({ targets: gfx, alpha: 1, delay, duration: FOG_RING_MS });
      this.host.scene.tweens.add({ targets: label, scale: 1, delay: delay + FOG_RING_MS / 2, duration: POP_MS, ease: EASE['back-out'].phaser, onComplete: off });
    }
  }

  // --- Fix approved and reset -----------------------------------------------------------------------------------------
  private fixApplied(wards: { from: string; to: string }[], prev: Snapshot | null, next: Snapshot): void {
    const { maze } = next;
    // Show where the fix landed: the camera goes to the first sealed corridor (also under reduced motion, as a jump).
    const first = wards.map((w) => this.host.wardPoint(w.from, w.to, maze)).find((p) => p !== null) ?? null;
    if (first !== null) this.host.showPoint(first);
    if (this.reduced()) return;
    for (const w of wards) this.pendingWards.add(`${w.from}>${w.to}`);
    this.host.redraw(); // draws the maze without the wards that are about to drop
    let remaining = wards.length;
    const landed = (): void => {
      remaining--;
      if (remaining <= 0) {
        this.pendingWards.clear();
        this.host.redraw();
      }
    };
    if (wards.length === 0) this.pendingWards.clear();
    for (const w of wards) {
      const p = this.host.wardPoint(w.from, w.to, maze);
      if (p === null) {
        landed();
        continue;
      }
      const ward = this.temp(this.host.scene.add.image(p.x, p.y - 40, 'ward').setDepth(12).setAlpha(0));
      this.tween({ targets: ward, y: p.y, alpha: 1, duration: WARD_DROP_MS, ease: EASE['back-out'].phaser }, () => {
        ward.destroy();
        landed();
      });
    }
    // The route's trail dissolves: the corridors of the old top path fade out.
    const old = prev?.maze.topPath?.nodes.filter((n) => n !== 'internet') ?? [];
    if (prev !== null && old.length > 1) {
      const g = this.temp(this.host.scene.add.graphics().setDepth(7));
      g.fillStyle(num(colors.accent), 0.55);
      for (let i = 1; i < old.length; i++) for (const c of this.host.routeCells(old[i - 1] as string, old[i] as string, prev.maze)) g.fillRect(c.x - TILE / 2 + 4, c.y - TILE / 2 + 4, TILE - 8, TILE - 8);
      this.tween({ targets: g, alpha: 0, duration: DISSOLVE_MS }, () => g.destroy());
    }
  }

  private fixReset(wards: { from: string; to: string }[], prev: Snapshot | null): void {
    if (this.reduced() || prev === null) return;
    for (const w of wards) {
      const p = this.host.wardPoint(w.from, w.to, prev.maze);
      if (p === null) continue;
      const ward = this.temp(this.host.scene.add.image(p.x, p.y, 'ward').setDepth(12));
      this.tween({ targets: ward, y: p.y - 40, alpha: 0, duration: WARD_DROP_MS, ease: EASE['quad-out'].phaser }, () => ward.destroy());
    }
  }

  /** The red fog overlays now on screen (the tests read them): room, hop number and how opaque the overlay is. */
  fogState(): { room: string; hop: number; alpha: number }[] {
    return [...this.fog].map(([room, f]) => ({ room, hop: f.hop, alpha: f.gfx.alpha })).sort((a, b) => (a.room < b.room ? -1 : 1));
  }

  /**
   * The ambient layer after each redraw: a torch on the wall above each room the player has seen (at most TORCH_MAX, by room id), and
   * fog drifting across the maze. Under reduced motion the torches are steady and there is no fog. Nothing here carries a fact.
   */
  syncAmbient(snapshot: Snapshot, seen: ReadonlySet<string>): void {
    const { maze } = snapshot;
    const reduced = snapshot.reducedMotion;
    const scene = this.host.scene;
    if (this.ambientFor !== maze) {
      for (const t of this.torches.values()) t.destroy();
      this.torches.clear();
      this.ambientFor = maze;
      this.ambientFog.killAll();
      const zone = new Phaser.Geom.Rectangle(0, 0, maze.width * TILE, maze.height * TILE);
      this.ambientFog.clearEmitZones();
      this.ambientFog.addEmitZone({ type: 'random', source: zone, quantity: 1 } as Phaser.Types.GameObjects.Particles.EmitZoneData);
    }
    const want = [...seen].filter((id) => maze.rooms.has(id)).sort().slice(0, TORCH_MAX);
    for (const [id, t] of [...this.torches]) {
      if (!want.includes(id)) {
        t.destroy();
        this.torches.delete(id);
      }
    }
    want.forEach((id, i) => {
      if (this.torches.has(id)) return;
      const r = (maze.rooms.get(id) as Maze['rooms'] extends ReadonlyMap<string, infer R> ? R : never).rect;
      const x = (r.c + Math.floor(r.w / 2)) * TILE + TILE / 2;
      const y = (r.r - 1) * TILE + TILE / 2 - 2;
      const torch = scene.add.image(x, y, 'torch').setDepth(3.5);
      this.torches.set(id, torch);
      if (!reduced) scene.tweens.add({ targets: torch, alpha: { from: 0.7, to: 1 }, scaleY: { from: 0.94, to: 1.06 }, duration: TORCH_FLICKER_MS + (i % 4) * 37, yoyo: true, repeat: -1, ease: EASE['sine-in-out'].phaser, delay: (i * 97) % TORCH_FLICKER_MS });
    });
    if (reduced) {
      for (const t of this.torches.values()) {
        scene.tweens.killTweensOf(t);
        t.setAlpha(1).setScale(1);
      }
      if (this.ambientFog.emitting) this.ambientFog.stop();
      this.ambientFog.killAll();
    } else if (!this.ambientFog.emitting && !document.hidden) this.ambientFog.start();
  }

  /** The tab is hidden or shown again: ambient fog stops making particles while nobody can see them. */
  pauseAmbient(hidden: boolean): void {
    this.ambientFog.setActive(!hidden);
    if (hidden) this.ambientFog.pause();
    else this.ambientFog.resume();
  }

  /** Ambient state the tests read. */
  ambientState(): { torches: number; fogEmitting: boolean; fogParticles: number } {
    return { torches: this.torches.size, fogEmitting: this.ambientFog.emitting && this.ambientFog.active, fogParticles: this.ambientFog.getAliveParticleCount() };
  }

  /** Finish and remove everything that is only decoration (the scene is going away, or a new maze replaces this one). */
  clearTemps(): void {
    for (const o of [...this.temps]) o.destroy();
    this.temps.clear();
  }
}
