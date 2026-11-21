'use client';
import { useEffect } from 'react';
import { BAR_TWEEN_MS, BOB_MS, BOB_PX, HOVER_MS, PANEL_MS, PRESS_MS, PULSE_MS, REDUCED_FADE_MS, reducedMotionStore } from '../render/motion';

/**
 * Publishes the motion tokens to CSS (one source: `render/motion.ts`) and keeps two switches on <html>: `data-reduced-motion` (the OS
 * setting or the in-game toggle) and `data-hc-hidden` (the tab is hidden, so looping animations pause). No visible output.
 */
export function MotionVars() {
  useEffect(() => {
    const root = document.documentElement;
    const apply = (): void => {
      const reduced = reducedMotionStore.get();
      root.dataset.reducedMotion = reduced ? 'true' : 'false';
      const ms = (n: number): string => `${n}ms`;
      root.style.setProperty('--hc-hover-ms', ms(reduced ? 0 : HOVER_MS));
      root.style.setProperty('--hc-press-ms', ms(reduced ? 0 : PRESS_MS));
      root.style.setProperty('--hc-panel-ms', ms(reduced ? REDUCED_FADE_MS : PANEL_MS));
      root.style.setProperty('--hc-bar-ms', ms(reduced ? 0 : BAR_TWEEN_MS));
      root.style.setProperty('--hc-pulse-ms', ms(PULSE_MS));
      root.style.setProperty('--hc-bob-ms', ms(BOB_MS));
      root.style.setProperty('--hc-bob-px', `${BOB_PX}px`);
    };
    const visibility = (): void => {
      if (document.hidden) root.dataset.hcHidden = '';
      else delete root.dataset.hcHidden;
    };
    apply();
    visibility();
    const off = reducedMotionStore.subscribe(apply);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      off();
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  return null;
}
