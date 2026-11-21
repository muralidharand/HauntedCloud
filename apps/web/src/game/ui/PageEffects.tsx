'use client';
import { useEffect, useRef } from 'react';
import { colors, nodeTypeStyles } from '../../analyst/tokens';
import { FLASH_ALPHA, FLASH_MS, KEY_FLY_MS, KEY_POP_MS, RING_BUMP_MS, TOAST_IN_MS, TOAST_MAX, TOAST_MS, TOAST_OUT_MS } from '../render/motion';
import { animateEl } from './motion-dom';

export interface KeyFlightItem {
  id: number;
  kind: 'skeleton' | 'cursed';
  /** Page position the key pops out at (the room), and the key ring it flies to. */
  from: { x: number; y: number };
  to: { x: number; y: number };
}

/** The key icon (original art): a ring, a shaft and two teeth. Colour from the tokens. */
function KeyIcon({ kind }: { kind: 'skeleton' | 'cursed' }) {
  const fill = kind === 'cursed' ? colors.accent : nodeTypeStyles.identity.fill;
  return (
    <svg width="28" height="28" viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden="true">
      <g fill={fill}>
        <rect x="1" y="0" width="3" height="1" />
        <rect x="0" y="1" width="1" height="2" />
        <rect x="4" y="1" width="1" height="2" />
        <rect x="1" y="3" width="3" height="1" />
        <rect x="2" y="4" width="1" height="5" />
        <rect x="3" y="6" width="2" height="1" />
        <rect x="3" y="8" width="2" height="1" />
      </g>
    </svg>
  );
}

/** A key that pops out of its room and flies to the key ring, which bumps. The key ring's count is the Model's: this adds nothing. */
export function KeyFlight({ item, onDone }: { item: KeyFlightItem; onDone: (id: number) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let alive = true;
    const run = async (): Promise<void> => {
      const dx = item.to.x - item.from.x;
      const dy = item.to.y - item.from.y;
      await animateEl(ref.current, [{ transform: 'translate(0, 0) scale(0)', opacity: 0 }, { transform: 'translate(0, -10px) scale(1.3)', opacity: 1 }], KEY_POP_MS, 'back-out');
      if (!alive) return;
      await animateEl(ref.current, [{ transform: 'translate(0, -10px) scale(1.3)', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(0.7)`, opacity: 1 }], KEY_FLY_MS, 'cubic-out');
      if (alive) {
        const ring = document.querySelector('[data-testid="key-ring"]');
        await animateEl(ring, [{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], RING_BUMP_MS, 'back-out');
      }
      onDone(item.id);
    };
    void run();
    return () => {
      alive = false;
    };
  }, [item, onDone]);
  return (
    <span ref={ref} className="pointer-events-none fixed z-50" style={{ left: item.from.x - 14, top: item.from.y - 14 }} data-testid="key-flight" data-kind={item.kind} aria-hidden="true">
      <KeyIcon kind={item.kind} />
    </span>
  );
}

/** The cursed-key flash: one purple veil over the maze, at most FLASH_ALPHA strong, gone in FLASH_MS. */
export function FlashOverlay({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void animateEl(ref.current, [{ opacity: FLASH_ALPHA }, { opacity: 0 }], FLASH_MS, 'quad-out').then(onDone);
  }, [onDone]);
  return <div ref={ref} className="pointer-events-none absolute inset-0 z-20 bg-accent" style={{ opacity: 0 }} data-testid="flash" aria-hidden="true" />;
}

export interface ToastItem {
  id: number;
  text: string;
}

function Toast({ item, onDone }: { item: ToastItem; onDone: (id: number) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const leaving = useRef(false);
  const leave = useRef<() => void>(() => undefined);
  useEffect(() => {
    let alive = true;
    void animateEl(ref.current, [{ transform: 'translateY(-8px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], TOAST_IN_MS, 'cubic-out');
    leave.current = () => {
      if (!alive || leaving.current) return;
      leaving.current = true;
      void animateEl(ref.current, [{ opacity: 1 }, { opacity: 0 }], TOAST_OUT_MS, 'quad-out').then(() => onDone(item.id));
    };
    // Stays TOAST_MS whatever the player presses (a key press never ends it), so there is time to read it.
    const timer = window.setTimeout(() => leave.current(), TOAST_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [item, onDone]);
  return (
    <button
      ref={ref}
      type="button"
      data-keeps-focus
      onClick={() => leave.current()}
      className="pointer-events-auto rounded-md border border-accent bg-surface-raised px-3 py-2 text-left text-sm text-text shadow-lg"
      data-testid="toast"
      aria-label={`${item.text} (click to dismiss)`}
    >
      {item.text}
    </button>
  );
}
/**
 * Toast messages, newest last, at most TOAST_MAX on screen. The words are announced by a polite live region that is always in the
 * page (a region added together with its text is not read by every screen reader); the visible toasts are buttons that close on click.
 */
export function ToastStack({ items, onDone }: { items: ToastItem[]; onDone: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed right-3 top-3 z-50 grid max-w-sm gap-2" data-testid="toasts">
      {items.slice(-TOAST_MAX).map((item) => (
        <Toast key={item.id} item={item} onDone={onDone} />
      ))}
    </div>
  );
}

/** The live region for toasts: mounted with the maze, so its later text is announced. */
export function ToastAnnouncer({ text }: { text: string }) {
  return (
    <p role="status" aria-live="polite" className="sr-only" data-testid="toast-live">
      {text}
    </p>
  );
}
