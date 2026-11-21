'use client';
import { stepKey } from '@hauntedcloud/engine';
import type { Score } from '../model/score';
import type { Maze, Run } from '../model/types';
import { NO_SINGLE_FIX, SEAL_BUTTON, WIN_TITLE } from './copy';
import { CARD_SLIDE_MS, COUNT_UP_MS, STAMP_MS } from '../render/motion';
import { animateEl, CountUp, useOnMount } from './motion-dom';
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
  // The card slides in and its rating is stamped; the numbers count up. Under reduced motion it just fades in.
  const ref = useOnMount((el) => void animateEl(el, [{ transform: 'translateY(-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], CARD_SLIDE_MS, 'cubic-out'));
  return (
    <section ref={ref} aria-label="You won" className="grid gap-2 rounded-md border border-accent bg-surface-raised px-3 py-2 text-sm" data-testid="win-panel">
      <p role="status">
        <span className="font-semibold">{WIN_TITLE}</span> You reached a crown jewel in {count(run.path.length, 'room', 'rooms')}. Your weight is <CountUp value={score.weight} ms={COUNT_UP_MS} />
        {score.par !== null ? (
          <>
            , the engine&apos;s best route weighs {score.par} (<Stamp rating={score.rating} />).
          </>
        ) : (
          '.'
        )}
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

/** The rating word, stamped onto the card (the text is the Model's rating). */
function Stamp({ rating }: { rating: string | null }) {
  const ref = useOnMount((el) => void animateEl(el, [{ transform: 'scale(2.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], STAMP_MS, 'back-out'));
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} className="inline-block font-semibold uppercase" data-testid="rating-stamp">
      {rating}
    </span>
  );
}