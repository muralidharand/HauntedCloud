/**
 * Keys are display only. Derived from the move log and engine data: the room type, the node finding
 * `iam:admin-equivalent` and the edge kinds of the step. They never change which moves are allowed.
 */
import type { Maze, Run } from './types';

export type AdminKeyReason = 'admin-equivalent' | 'privilege-step';
export interface Keys {
  /** Identity rooms entered, in order (one identity key each). */
  identityKeys: string[];
  /** Set when the player entered an admin-equivalent identity or crossed a pass-role / escalate step. */
  adminKey: { reason: AdminKeyReason; room: string } | null;
}

export function keysFor(maze: Maze, run: Run): Keys {
  const identityKeys: string[] = [];
  let adminKey: Keys['adminKey'] = null;
  for (const move of run.moves) {
    const room = maze.rooms.get(move.to);
    if (room?.type === 'identity') identityKeys.push(room.id);
    if (adminKey === null) {
      if (move.step.kinds.some((k) => k === 'pass-role' || k === 'escalate')) adminKey = { reason: 'privilege-step', room: move.to };
      else if (room?.type === 'identity' && room.isAdminEquivalent) adminKey = { reason: 'admin-equivalent', room: move.to };
    }
  }
  return { identityKeys, adminKey };
}
