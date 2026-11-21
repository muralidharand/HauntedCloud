'use client';
import { useEffect, useRef, useState } from 'react';
import type { Selection } from '@/analyst/state';
import { pickExit } from '../model/directions';
import type { Maze, Run, RunAction } from '../model/types';
import type { MazeGame } from '../render/boot';
import type { HoverTarget } from '../render/MazeScene';
import { focusMaze, KEY_DIRECTION, shouldHandleKey } from './keys';
import { CanvasTip } from './CanvasTip';
import { Minimap } from './Minimap';
import { useEffectList } from './motion-dom';
import { FlashOverlay, KeyFlight, type KeyFlightItem } from './PageEffects';
import { count } from './plural';
import { colors } from '@/analyst/tokens';
import { reducedMotionStore, VIGNETTE_ALPHA } from '../render/motion';
import { playSound } from './sound';
import { useReducedMotion } from './useReducedMotion';

export interface MazeViewProps {
  maze: Maze;
  run: Run;
  selection: Selection | null;
  /** Hop number per room for the blast radius view, or null. */
  blastHops: ReadonlyMap<string, number> | null;
  onRun: (action: RunAction) => void;
  onSelect: (selection: Selection) => void;
  /** F: open the Fix tab for the selected choke point (or the best one). */
  onFixKey: () => void;
  /** The renderer could not start (no WebGL or canvas, blocked download). */
  onFailed: () => void;
  /** A coach mark that points at a room of the maze: an anchor element is kept at that room's place on the canvas. */
  coach?: { target: 'door' | 'pumpkin'; room: string } | null;
  /** A short message for the toast stack (the cursed key). */
  onToast?: (text: string) => void;
}

/** Transparent in the middle, the background token at VIGNETTE_ALPHA in the corners. */
const vignette = `radial-gradient(ellipse at center, transparent 60%, ${colors.background}${Math.round(VIGNETTE_ALPHA * 255).toString(16).padStart(2, '0')} 100%)`;

const e2e = (): URLSearchParams | null => (process.env.NEXT_PUBLIC_E2E === '1' && typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null);

/** The maze: a Phaser canvas (loaded on demand) plus keyboard and pointer input. Draws Model state only. */
export default function MazeView({ maze, run, selection, blastHops, onRun, onSelect, onFixKey, onFailed, coach = null, onToast }: MazeViewProps) {
  const [flights, addFlight, removeFlight] = useEffectList<KeyFlightItem>();
  const [flashes, addFlash, removeFlash] = useEffectList<{ id: number }>();
  const reducedMotion = useReducedMotion();
  const [anchor, setAnchor] = useState<{ x: number; y: number; angle: number | null } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const game = useRef<MazeGame | null>(null);
  const [ready, setReady] = useState(false);
  const [focusEntry, setFocusEntry] = useState<string | null>(null);
  const [hover, setHover] = useState<{ target: HoverTarget; width: number } | null>(null);
  const latest = useRef({ maze, run, onRun, onSelect, onFailed });
  const effects = useRef({ addFlight, addFlash, onToast });
  useEffect(() => {
    latest.current = { maze, run, onRun, onSelect, onFailed };
    effects.current = { addFlight, addFlash, onToast };
  });

  // Create the Phaser game once per mount; destroy it on unmount (house change or Lights on).
  useEffect(() => {
    let cancelled = false;
    let created: MazeGame | null = null;
    const start = async (): Promise<void> => {
      if (e2e()?.get('maze') === 'fail') throw new Error('maze start disabled for a test');
      const { createMazeGame } = await import('../render/boot');
      const g = await createMazeGame(host.current as HTMLElement, {
        onEffect: (effect) => {
          const fx = effects.current;
          if (effect.type === 'sound') playSound(effect.name);
          else if (effect.type === 'toast') fx.onToast?.(effect.text);
          else if (effect.type === 'flash') fx.addFlash({});
          else if (effect.type === 'key') {
            if (reducedMotionStore.get()) return; // no flight under reduced motion: the key ring already shows the key
            const el = host.current;
            const ring = document.querySelector('[data-testid="key-ring"]');
            const at = game.current?.screenPosition(effect.room) ?? null;
            if (el === null || ring === null || at === null) return;
            const box = el.getBoundingClientRect();
            const to = ring.getBoundingClientRect();
            fx.addFlight({ kind: effect.kind, from: { x: box.left + at.x, y: box.top + at.y }, to: { x: to.left + to.width / 2, y: to.top + to.height / 2 } });
          }
        },
        onHover: (target) => setHover(target === null ? null : { target, width: host.current?.clientWidth ?? 800 }),
        onRoom: (id) => {
          const { maze: m, run: r } = latest.current;
          const room = m.rooms.get(id);
          if (room === undefined) return;
          if (r.status === 'choosing' && room.isEntryPoint) latest.current.onRun({ type: 'choose-entry', room: id });
          else if (r.status === 'playing') latest.current.onRun({ type: 'move', room: id });
          latest.current.onSelect({ kind: 'node', id });
        },
        onRoute: (a, b, cell) => {
          const { maze: m, run: r } = latest.current;
          const current = r.path[r.path.length - 1];
          const ab = m.corridors.get(`${a}>${b}`);
          const ba = m.corridors.get(`${b}>${a}`);
          // A two-way route: the direction of the player's room, else the half of the route that was clicked (arrows sit at one third and two thirds).
          const link = m.links.find((l) => l.a === a && l.b === b);
          const cells = link !== undefined && !link.route.tunnel ? link.route.cells : [];
          const at = cells.findIndex((x) => x.c === cell.c && x.r === cell.r);
          const secondHalf = at >= 0 && at >= cells.length / 2;
          const pick = (current === a ? ab ?? ba : current === b ? ba ?? ab : secondHalf ? ba ?? ab : ab ?? ba) ?? null;          if (pick !== null) latest.current.onSelect({ kind: 'edge', id: pick.edgeIds[0] as string });
        },
      });
      if (cancelled) g.destroy();
      else {
        created = g;
        game.current = g;
        setReady(true);
      }
    };
    start().catch(() => {
      if (!cancelled) latest.current.onFailed();
    });
    return () => {
      cancelled = true;
      created?.destroy();
      game.current = null;
      setReady(false);
    };
  }, []);

  // Test hook: compiled in only when the build sets NEXT_PUBLIC_E2E=1 (the module is not bundled otherwise).
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_E2E !== '1') return;
    let installed = false;
    void import('../test-hook').then(({ buildHook }) => {
      window.__hcMaze = buildHook(() => latest.current, () => game.current, () => host.current);
      installed = true;
    });
    return () => {
      if (installed) delete window.__hcMaze;
    };
  }, []);

  // The maze takes focus when it is ready, and gets it back after a click on a HUD or panel button (those buttons are not
  // inside the maze, so without this the keys would go to the page body). data-keeps-focus opts a control out.
  useEffect(() => {
    if (ready) focusMaze(host.current);
  }, [ready]);
  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest('button, [role="tab"]') ?? null;
      if (button === null || button.closest('[data-keeps-focus], dialog, [role="dialog"]') !== null) return;
      if (button.closest('[data-testid="maze-host"]') === null) return;
      window.requestAnimationFrame(() => focusMaze(host.current));
    };
    // Capture phase: the clicked button may be gone from the page (replaced by the re-render) before a bubbling listener runs.
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
  // Push the Model state to the renderer.
  useEffect(() => {
    if (!ready || game.current === null) return;
    game.current.setSnapshot({
      maze,
      run,
      selection,
      focusEntry: run.status === 'choosing' ? (focusEntry ?? maze.entryPoints[0] ?? null) : null,
      revealAll: e2e()?.get('reveal') === 'all',
      reducedMotion,
      blastHops,
    });
  }, [ready, maze, run, selection, focusEntry, blastHops, reducedMotion]);
  // Keep the coach mark's anchor on its room while the camera moves (one animation-frame loop, only while a mark points at a room).
  useEffect(() => {
    if (coach === null || !ready) return;
    let frame = 0;
    const follow = (): void => {
      const p = game.current?.screenPosition(coach.room) ?? null;
      // A room outside the visible part of the canvas: the anchor stays at the canvas edge on the room's side, so the mark points that way.
      const w = host.current?.clientWidth ?? 0;
      const h = host.current?.clientHeight ?? 0;
      const edge = 16;
      let next: { x: number; y: number; angle: number | null } | null = null;
      if (p !== null) {
        const x = Math.round(Math.max(edge, Math.min(w - edge, p.x)));
        const y = Math.round(Math.max(edge, Math.min(h - edge, p.y)));
        // Off screen: an arrow at the edge points from the anchor toward the room (degrees, 0 = right).
        const off = x !== Math.round(p.x) || y !== Math.round(p.y);
        next = { x, y, angle: off ? Math.round((Math.atan2(p.y - y, p.x - x) * 180) / Math.PI) : null };
      }
      setAnchor((prev) => (prev?.x === next?.x && prev?.y === next?.y && prev?.angle === next?.angle ? prev : next));
      frame = window.requestAnimationFrame(follow);
    };
    frame = window.requestAnimationFrame(follow);
    return () => window.cancelAnimationFrame(frame);
  }, [coach, ready]);

  // One keydown listener on the window for the life of the maze, so the keys work wherever focus is (the page body after a
  // click on a HUD button, the canvas, a panel). Text fields, open dialogs and modifier chords are left alone (shouldHandleKey).
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!shouldHandleKey(event)) return;
    const direction = KEY_DIRECTION[event.key];
    if (direction !== undefined) {
      event.preventDefault();
      if (run.status === 'choosing') {
        const list = maze.entryPoints;
        if (list.length === 0) return;
        const at = Math.max(0, list.indexOf(focusEntry ?? (list[0] as string)));
        const step = direction === 'up' || direction === 'left' ? -1 : 1;
        setFocusEntry(list[(at + step + list.length) % list.length] as string);
      } else {
        const exit = pickExit(maze, run, direction);
        if (exit !== null) onRun({ type: 'move', room: exit.corridor.to });
        else onRun({ type: 'note', text: 'No way out on that side.' });
      }
      return;
    }
    if (event.key === 'f' || event.key === 'F') {
      event.preventDefault();
      onFixKey();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (run.status === 'choosing') {
        const target = focusEntry ?? maze.entryPoints[0];
        if (target !== undefined) onRun({ type: 'choose-entry', room: target });
        if (target !== undefined) onSelect({ kind: 'node', id: target });
      } else {
        const current = run.path[run.path.length - 1];
        if (current !== undefined) onSelect({ kind: 'node', id: current });
      }
    }
  };

  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    keyHandler.current = onKeyDown;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => keyHandler.current(event);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, []);
  const current = run.path[run.path.length - 1];
  return (
    <section aria-label="Maze" className="relative min-h-48 min-w-0 flex-1 overflow-hidden bg-background" data-testid="maze-view" data-ready={ready ? 'true' : 'false'}>
      <div
        ref={host}
        tabIndex={0}
        role="application"
        aria-label={`Maze of ${count(maze.rooms.size, 'room', 'rooms')}. Arrow keys or W A S D move, Enter inspects, L turns the lights on.`}
        onPointerUp={() => focusMaze(host.current)}
        className="absolute inset-0 focus:outline-3 focus:-outline-offset-3 focus:outline-accent"
        data-testid="maze-canvas"
      />
      {/* Ambient vignette (atmosphere only; static, so it stays under reduced motion). */}
      <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: vignette }} data-testid="vignette" />
      {hover !== null ? <CanvasTip target={hover.target} maze={maze} width={hover.width} /> : null}
      {coach !== null && anchor !== null ? (
        <span aria-hidden data-coach={coach.target} data-offscreen={anchor.angle === null ? undefined : 'true'} className="pointer-events-none absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center" style={{ left: anchor.x, top: anchor.y }}>
          {anchor.angle !== null ? (
            <svg width="22" height="22" viewBox="0 0 10 10" style={{ transform: `rotate(${anchor.angle}deg)` }} data-testid="coach-edge-arrow" className="fill-accent-hover drop-shadow">
              <path d="M1 2 L9 5 L1 8 L3 5 Z" />
            </svg>
          ) : null}
        </span>
      ) : null}
      {flights.map((item) => (
        <KeyFlight key={item.id} item={item} onDone={removeFlight} />
      ))}
      {flashes.map((item) => (
        <FlashOverlay key={item.id} onDone={() => removeFlash(item.id)} />
      ))}
      <Minimap maze={maze} run={run} />
      <p className="sr-only" data-testid="maze-summary">
        {count(maze.rooms.size, 'room', 'rooms')}, {count(maze.entryPoints.length, 'entry point', 'entry points')}, {count(maze.crownJewels.length, 'crown jewel', 'crown jewels')}.{' '}
        {current !== undefined ? `You are in ${maze.rooms.get(current)?.name ?? current}.` : 'Choose an entry point.'}
      </p>
    </section>
  );
}
