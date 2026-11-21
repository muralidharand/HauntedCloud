'use client';
import { useEffect, useState } from 'react';
import { COACH_MARKS } from './copy';

interface Spot {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Bottom edge of the heads-up display (the callout is kept below it so it never covers the buttons). */
  hudBottom: number;
  /** The target is a room outside the visible canvas (its anchor sits at the edge with an arrow). */
  offscreen: boolean;
}

/**
 * One coach mark: a callout with one plain sentence, pointing at a real element (`data-coach` in the page). It never blocks
 * the game: only its two buttons take the pointer, and Escape dismisses it. The position follows the element (the camera moves).
 */
export function CoachMark({ index, onDone, onSkip }: { index: number; onDone: () => void; onSkip: () => void }) {
  const mark = COACH_MARKS[index];
  const [at, setAt] = useState<Spot | null>(null);
  useEffect(() => {
    if (mark === undefined) return;
    let frame = 0;
    const follow = (): void => {
      const el = document.querySelector<HTMLElement>(`[data-coach="${mark.target}"]`);
      if (el !== null) {
        const r = el.getBoundingClientRect();
        const hud = document.querySelector('[data-testid="hud"]')?.getBoundingClientRect().bottom ?? 0;
        const next = { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), hudBottom: Math.round(hud), offscreen: el.dataset.offscreen === 'true' };
        setAt((prev) => (prev !== null && prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.height === next.height && prev.hudBottom === next.hudBottom && prev.offscreen === next.offscreen ? prev : next));
      } else setAt(null);
      frame = window.requestAnimationFrame(follow);
    };
    frame = window.requestAnimationFrame(follow);
    return () => window.cancelAnimationFrame(frame);
  }, [mark]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && document.querySelector('dialog[open]') === null) onDone();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDone]);
  if (mark === undefined || at === null) return null;
  // The element is outlined; the callout sits just below it, or below the whole HUD when the element is inside the HUD.
  const below = at.top + at.height + 12;
  const top = Math.min(Math.max(below, at.top < at.hudBottom ? at.hudBottom + 8 : below), window.innerHeight - 150);
  const centre = at.left + at.width / 2;
  const left = Math.max(8, Math.min(centre - 140, window.innerWidth - 296));
  const joined = top === below;
  return (
    <>
      <div aria-hidden className="pointer-events-none fixed z-40 rounded-md border-2 border-accent" style={{ left: at.left - 4, top: at.top - 4, width: at.width + 8, height: at.height + 8 }} data-testid="coach-outline" />
      <div className="pointer-events-none fixed z-40" style={{ left, top, width: 288 }} data-testid="coach-mark" data-mark={mark.target} role="note" aria-label="Tip for your first run">
        <div className="pointer-events-auto grid gap-2 rounded-md border border-accent bg-surface-raised p-3 text-sm text-text shadow-lg">
          <p>{mark.text}</p>
          {at.offscreen ? <p className="text-xs text-text-muted" data-testid="coach-offscreen">It is off screen: follow the arrow at the edge of the maze.</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" data-keeps-focus data-testid="coach-next" className="min-h-11 rounded-md border border-accent bg-accent px-3 text-sm font-semibold text-background hover:bg-accent-hover" onClick={onDone}>
              {index === COACH_MARKS.length - 1 ? 'Got it' : 'Next'}
            </button>
            <button type="button" data-keeps-focus data-testid="coach-skip" className="min-h-11 rounded-md border border-border px-3 text-sm hover:border-accent" onClick={onSkip}>
              Skip tips
            </button>
          </div>
        </div>
        {joined ? <span aria-hidden className="absolute -top-2 h-3 w-3 rotate-45 border-l border-t border-accent bg-surface-raised" style={{ left: Math.max(12, Math.min(centre - left - 6, 270)) }} /> : null}
      </div>
    </>
  );
}