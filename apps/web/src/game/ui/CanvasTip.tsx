'use client';
import { displayText } from '@/analyst/text';
import type { Maze } from '../model/types';
import type { HoverTarget } from '../render/MazeScene';
import { tipById } from './copy';
import { FloatingTip, TipBody } from './Tip';

/** The tip for what the pointer is over on the canvas: the full room name and what its type and role mean, or every label of a route. */
export function CanvasTip({ target, maze, width }: { target: HoverTarget; maze: Maze; width: number }) {
  const left = Math.max(4, Math.min(target.x + 14, width - 268));
  const top = target.y + 14;
  if (target.kind === 'room') {
    const room = maze.rooms.get(target.id);
    if (room === undefined) return null;
    const typeTip = tipById(`type-${room.type}`);
    const roles = [room.isEntryPoint ? tipById('door') : undefined, room.isCrownJewel ? tipById('pumpkin') : undefined].filter((t) => t !== undefined);
    return (
      <FloatingTip x={left} y={top}>
        <span className="block break-words font-semibold" data-testid="canvas-tip-name">
          {displayText(room.name)}
        </span>
        {room.state === 'sealed' ? <span className="block text-text-muted">sealed: no route into it is open</span> : null}
        {roles.map((t) => (
          <span key={t.id} className="mt-1 block">
            <TipBody tip={t} />
          </span>
        ))}
        {typeTip !== undefined ? (
          <span className="mt-1 block">
            <TipBody tip={typeTip} />
          </span>
        ) : null}
      </FloatingTip>
    );
  }
  return (
    <FloatingTip x={left} y={top}>
      {target.lines.map((line) => (
        <span key={line} className="block break-words" data-testid="canvas-tip-line">
          {displayText(line)}
        </span>
      ))}
    </FloatingTip>
  );
}
