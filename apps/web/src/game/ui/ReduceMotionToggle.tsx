'use client';
import { useReducedMotion } from './useReducedMotion';
import { reducedMotionStore } from '../render/motion';
import { Tip } from './Tip';

/** "Reduce motion": turns off shaking, flashing and movement effects. Stored per browser; the system setting also turns it on. */
export function ReduceMotionToggle({ className }: { className: string }) {
  const reduced = useReducedMotion();
  const toggled = reducedMotionStore.toggleOn();
  const system = reduced && !toggled;
  return (
    <Tip id="reduce-motion">
      <button type="button" className={className} aria-pressed={reduced} onClick={() => reducedMotionStore.setToggle(!toggled)} data-testid="reduce-motion">
        Reduce motion{system ? ' (system)' : ''}
      </button>
    </Tip>
  );
}
