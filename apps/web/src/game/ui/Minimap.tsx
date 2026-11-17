'use client';
import { useEffect, useRef } from 'react';
import { colors, nodeTypeStyles } from '@/analyst/tokens';
import { revealed } from '../model/reveal';
import { KIND_CODE } from '../model/tilemap';
import type { Maze, Run } from '../model/types';

const MAX_W = 168;
const MAX_H = 128;

/**
 * A small map of the whole maze in the corner: walls and floors dimmed, revealed rooms bright, entry points outlined in
 * red, and the player's room in the accent colour. Decoration for orientation only (hidden from assistive technology:
 * the room list and the HUD say the same in text). Drawn from Model state; colours come from the design tokens.
 */
export function Minimap({ maze, run }: { maze: Maze; run: Run }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scale = Math.max(1, Math.floor(Math.min(MAX_W / maze.width, MAX_H / maze.height)));
  const width = maze.width * scale;
  const height = maze.height * scale;

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    ctx.clearRect(0, 0, width, height);
    const { kinds } = maze.tiles;
    for (let r = 0; r < maze.height; r++) {
      for (let c = 0; c < maze.width; c++) {
        const k = kinds[r * maze.width + c];
        if (k === KIND_CODE.empty) continue;
        ctx.fillStyle = k === KIND_CODE.wall ? colors.border : colors['text-muted'];
        ctx.globalAlpha = k === KIND_CODE.wall ? 0.9 : 0.55;
        ctx.fillRect(c * scale, r * scale, scale, scale);
      }
    }
    ctx.globalAlpha = 1;
    const seen = revealed(maze, run);
    const current = run.path[run.path.length - 1];
    for (const room of maze.rooms.values()) {
      const { c, r, w, h } = room.rect;
      const known = seen.has(room.id);
      ctx.globalAlpha = known ? 1 : 0.35;
      ctx.fillStyle = room.isCrownJewel ? colors['crown-jewel'] : nodeTypeStyles[room.type].fill;
      ctx.fillRect(c * scale, r * scale, w * scale, h * scale);
      if (room.isEntryPoint) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = colors.critical;
        ctx.lineWidth = Math.max(1, Math.floor(scale / 2));
        ctx.strokeRect(c * scale, r * scale, w * scale, h * scale);
      }
      if (room.id === current) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = colors.accent;
        ctx.lineWidth = Math.max(2, scale);
        ctx.strokeRect(c * scale - 1, r * scale - 1, w * scale + 2, h * scale + 2);
        ctx.fillStyle = colors.accent;
        ctx.fillRect(Math.floor((c + w / 2) * scale) - scale, Math.floor((r + h / 2) * scale) - scale, scale * 2, scale * 2);
      }
    }
    ctx.globalAlpha = 1;
  }, [maze, run, scale, width, height]);

  return (
    <canvas
      ref={canvas}
      width={width}
      height={height}
      aria-hidden="true"
      data-testid="minimap"
      data-player={run.path[run.path.length - 1] ?? ''}
      className="pointer-events-none absolute bottom-2 right-2 rounded border border-border bg-surface/90"
      style={{ width, height }}
    />
  );
}
