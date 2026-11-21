'use client';
import { useEffect, useState } from 'react';

/**
 * The menace level as a bar. It fills to the score when it appears and tweens when the score changes (CSS, `--hc-bar-ms`);
 * it pulses while the engine calls the top path critical. The number and the word stay in text beside it.
 */
export function MenaceBar({ score, critical }: { score: number; critical: boolean }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setShown(score));
    return () => window.cancelAnimationFrame(frame);
  }, [score]);
  const width = Math.max(0, Math.min(100, shown));
  return (
    <div className="mt-1 h-1.5 w-28 overflow-hidden rounded bg-border" role="presentation" data-testid="menace-bar" data-score={score} data-critical={critical ? 'true' : 'false'}>
      <div className={`h-full rounded bg-critical ${critical ? 'hc-pulse' : ''}`} style={{ width: `${width}%`, transition: 'width var(--hc-bar-ms) cubic-bezier(0.33, 1, 0.68, 1)' }} />
    </div>
  );
}
