'use client';
import { useEffect, useRef, useState } from 'react';
import { EASE, REDUCED_FADE_MS, reducedMotionStore, registerEffect, type EaseName } from '../render/motion';

/**
 * Motion for the page (HUD, toasts, win card) with the Web Animations API: no library, no timers of its own. Every animation is
 * registered with the settle registry (a key press finishes it), and under reduced motion it is skipped or becomes a short fade.
 */
export function animateEl(el: Element | null, keyframes: Keyframe[], ms: number, ease: EaseName = 'cubic-out'): Promise<void> {
  if (el === null || typeof el.animate !== 'function') return Promise.resolve();
  const reduced = reducedMotionStore.get();
  const frames = reduced ? [{ opacity: 0 }, { opacity: 1 }] : keyframes;
  const animation = el.animate(frames, { duration: reduced ? REDUCED_FADE_MS : ms, easing: EASE[ease].css, fill: 'both' });
  return new Promise((resolve) => {
    const off = registerEffect(() => {
      try {
        animation.finish();
      } catch {
        /* already finished */
      }
    });
    const end = (): void => {
      off();
      resolve();
    };
    animation.onfinish = end;
    animation.oncancel = end;
  });
}

/**
 * A number that counts to `value` (up, or down from `from`). The text is the final value from the first render, so tests and screen
 * readers always see the real number; the count is a visual effect written into the element after paint and removed at the end.
 */
export function CountUp({ value, from = 0, ms, className }: { value: number; from?: number; ms: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el === null || reducedMotionStore.get() || from === value) return;
    let frame = 0;
    let start = 0;
    const finish = (): void => {
      window.cancelAnimationFrame(frame);
      el.textContent = String(value);
      off();
    };
    const off = registerEffect(finish);
    const tick = (now: number): void => {
      if (start === 0) start = now;
      const t = Math.min(1, (now - start) / ms);
      el.textContent = String(Math.round(from + (value - from) * (1 - (1 - t) * (1 - t))));
      if (t < 1) frame = window.requestAnimationFrame(tick);
      else finish();
    };
    frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
      off();
      el.textContent = String(value);
    };
  }, [value, from, ms]);
  return (
    <span ref={ref} className={className}>
      {value}
    </span>
  );
}

/** Run `play` once after the element mounts (a slide, a stamp). */
export function useOnMount(play: (el: HTMLElement) => void): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current !== null) play(ref.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);
  return ref;
}

/** A list of short-lived page effects (key flights, toasts) with an `id`. */
export function useEffectList<T extends { id: number }>(): [T[], (item: Omit<T, 'id'>) => void, (id: number) => void] {
  const [items, setItems] = useState<T[]>([]);
  const next = useRef(1);
  return [
    items,
    (item) => setItems((list) => [...list, { ...item, id: next.current++ } as T]),
    (id) => setItems((list) => list.filter((x) => x.id !== id)),
  ];
}
