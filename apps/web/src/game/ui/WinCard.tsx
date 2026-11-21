'use client';
import { stepKey } from '@hauntedcloud/engine';
import type { Score } from '../model/score';
import type { Maze, Run } from '../model/types';
import { NO_SINGLE_FIX, SEAL_BUTTON, WIN_TITLE } from './copy';
import { count } from './plural';
import { sealTarget } from './seal';

interface WinCardProps {
  maze: Maze;
  run: Run;
  score: Score;
  /** Opens the Fix tab with this choke point selected (the same action as the F key). */
  onSeal?: (key: string) => void;
}

/** Shown when the run is won: what happened, and the primary button that turns the player into the defender. */
export function WinCard({ maze, run, score, onSeal }: WinCardProps) {
  const target = sealTarget(maze);
  return (
    <section aria-label="You won" className="grid gap-2 rounded-md border border-accent bg-surface-raised px-3 py-2 text-sm" data-testid="win-panel">
      <p role="status">
        <span className="font-semibold">{WIN_TITLE}</span> You reached a crown jewel in {count(run.path.length, 'room', 'rooms')}. Your weight is {score.weight}
        {score.par !== null ? `, the engine's best route weighs ${score.par} (${score.rating}).` : '.'}
      </p>
      {target !== null && onSeal !== undefined ? (
        <div>
          <button
            type="button"
            data-keeps-focus
            data-coach="seal"
            data-testid="seal-it"
            className="min-h-11 rounded-md border border-accent bg-accent px-4 text-sm font-semibold text-background hover:bg-accent-hover"
            onClick={() => onSeal(stepKey(target))}
          >
            {SEAL_BUTTON}
          </button>
        </div>
      ) : (
        <p className="text-text-muted" data-testid="no-single-fix">
          {NO_SINGLE_FIX}
        </p>
      )}
    </section>
  );
}
