'use client';
import { cloneElement, useCallback, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { tipById, type Tip as TipText } from './copy';

/** The words of a tip as one sentence for screen readers. */
export const tipSentence = (tip: TipText): string => `${tip.name}: ${tip.meaning}${tip.cloud === '' ? '' : ` In the cloud: ${tip.cloud}`}`;

/** Keyboard focus (not a mouse click). Where the browser cannot tell, count it as keyboard focus. */
function focusVisible(el: Element): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true;
  }
}

/** A tip bubble: the meaning, then the "In the cloud" line when there is one. */
export function TipBody({ tip }: { tip: TipText }) {
  return (
    <>
      <span className="block font-semibold">{tip.name}</span>
      <span className="block">{tip.meaning}</span>
      {tip.cloud === '' ? null : (
        <span className="mt-1 block text-text-muted">
          <span className="font-semibold text-text">In the cloud: </span>
          {tip.cloud}
        </span>
      )}
    </>
  );
}

/**
 * A plain-language tooltip around ONE element (a button, a line of text). It shows on pointer hover, on keyboard focus of the
 * element, and by tap on touch; it closes on Escape and when the pointer leaves. The bubble ignores the pointer (it never covers the controls beside and below it;
 * the same text is in the How to play glossary and is read by screen readers). The text is also read by screen readers through `aria-describedby`, whether or not the bubble is open.
 * A tip explains; the label on the element still says the fact.
 */
export function Tip({ id, children, className = '' }: { id: string; children: ReactElement<{ 'aria-describedby'?: string }>; className?: string }) {
  const tip = tipById(id);
  const descId = useId();
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const bubble = useRef<HTMLSpanElement>(null);
  const lastPointer = useRef<string>('mouse');
  useLayoutEffect(() => {
    if (!open || bubble.current === null) return;
    const rect = bubble.current.getBoundingClientRect();
    if (rect.right > window.innerWidth - 8) setAlignRight(true);
  }, [open]);
  const close = useCallback(() => {
    setOpen(false);
    setAlignRight(false);
  }, []);
  if (tip === undefined) return children;
  return (
    <span
      className={`relative inline-flex max-w-full ${className}`}
      data-tip={id}
      onPointerEnter={(event) => {
        lastPointer.current = event.pointerType;
        if (event.pointerType !== 'touch') setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'touch') close();
      }}
      onClick={() => {
        if (lastPointer.current === 'touch') setOpen((v) => !v);
      }}
      onFocus={(event) => {
        if (event.target instanceof Element && focusVisible(event.target)) setOpen(true);
      }}
      onBlur={close}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          close();
        }
      }}
    >
      {cloneElement(children, { 'aria-describedby': [children.props['aria-describedby'], descId].filter(Boolean).join(' ') })}
      <span id={descId} className="sr-only">
        {tipSentence(tip)}
      </span>
      {open ? (
        <span ref={bubble} className={`pointer-events-none absolute top-full z-30 pt-1 ${alignRight ? 'right-0' : 'left-0'}`} data-testid="tip-bubble" data-tip-id={id} aria-hidden="true">
          <span className="block w-64 max-w-[80vw] rounded-md border border-border bg-surface-raised p-2 text-xs text-text shadow-lg">
            <TipBody tip={tip} />
          </span>
        </span>
      ) : null}
    </span>
  );
}

/** A tip bubble placed by the caller (used for things drawn on the canvas). */
export function FloatingTip({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div
      className="pointer-events-none absolute z-30 w-64 max-w-[80vw] rounded-md border border-border bg-surface-raised p-2 text-xs text-text shadow-lg"
      style={{ left: x, top: y }}
      data-testid="canvas-tip"
      role="status"
    >
      {children}
    </div>
  );
}
