'use client';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Selection } from '@/analyst/state';
import { pickExit, type Direction } from '../model/directions';
import type { Maze, Run, RunAction } from '../model/types';
import type { MazeGame } from '../render/boot';
import { Minimap } from './Minimap';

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
}

const KEY_DIRECTION: Record<string, Direction> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right', W: 'up', S: 'down', A: 'left', D: 'right',
};

const e2e = (): URLSearchParams | null => (process.env.NEXT_PUBLIC_E2E === '1' && typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null);

/** The maze: a Phaser canvas (loaded on demand) plus keyboard and pointer input. Draws Model state only. */
export default function MazeView({ maze, run, selection, blastHops, onRun, onSelect, onFixKey, onFailed }: MazeViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const game = useRef<MazeGame | null>(null);
  const [ready, setReady] = useState(false);
  const [focusEntry, setFocusEntry] = useState<string | null>(null);
  const latest = useRef({ maze, run, onRun, onSelect, onFailed });
  useEffect(() => {
    latest.current = { maze, run, onRun, onSelect, onFailed };
  });

  // Create the Phaser game once per mount; destroy it on unmount (house change or Lights on).
  useEffect(() => {
    let cancelled = false;
    let created: MazeGame | null = null;
    const start = async (): Promise<void> => {
      if (e2e()?.get('maze') === 'fail') throw new Error('maze start disabled for a test');
      const { createMazeGame } = await import('../render/boot');
      const g = await createMazeGame(host.current as HTMLElement, {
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

  // Push the Model state to the renderer.
  useEffect(() => {
    if (!ready || game.current === null) return;
    const reducedMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    game.current.setSnapshot({
      maze,
      run,
      selection,
      focusEntry: run.status === 'choosing' ? (focusEntry ?? maze.entryPoints[0] ?? null) : null,
      revealAll: e2e()?.get('reveal') === 'all',
      reducedMotion,
      blastHops,
    });
  }, [ready, maze, run, selection, focusEntry, blastHops]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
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

  const current = run.path[run.path.length - 1];
  return (
    <section aria-label="Maze" className="relative min-h-48 min-w-0 flex-1 overflow-hidden bg-background" data-testid="maze-view" data-ready={ready ? 'true' : 'false'}>
      <div
        ref={host}
        tabIndex={0}
        role="application"
        aria-label={`Maze of ${maze.rooms.size} rooms. Arrow keys or W A S D move, Enter inspects, L turns the lights on.`}
        onKeyDown={onKeyDown}
        className="absolute inset-0 focus-visible:outline-2 focus-visible:outline-accent"
        data-testid="maze-canvas"
      />
      <Minimap maze={maze} run={run} />
      <p className="sr-only" data-testid="maze-summary">
        {maze.rooms.size} rooms, {maze.entryPoints.length} entry points, {maze.crownJewels.length} crown jewels.{' '}
        {current !== undefined ? `You are in ${maze.rooms.get(current)?.name ?? current}.` : 'Choose an entry point.'}
      </p>
    </section>
  );
}
