'use client';

import { useEffect, useRef, type ReactNode } from 'react';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** `drawer`: right-hand panel on wide screens; `sheet`: bottom sheet on every width unless `wideAs` says otherwise. */
  variant: 'drawer' | 'sheet';
  testId?: string;
  children: ReactNode;
}

/**
 * A modal built on the native <dialog> element: the browser traps focus, closes on Escape and
 * returns focus to the control that opened it. Bottom sheet on narrow screens; the `drawer`
 * variant becomes a right-hand panel from the xl breakpoint.
 */
export function Dialog({ open, onClose, title, variant, testId, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // `close` events fired by our own dialog.close() must not call onClose again.
  const closingByCode = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) {
      closingByCode.current = true;
      dialog.close();
    }
  }, [open]);

  const handleClose = (): void => {
    if (closingByCode.current) {
      closingByCode.current = false;
      return;
    }
    onClose();
  };

  const wide = variant === 'drawer' ? 'xl:inset-y-0 xl:left-auto xl:right-0 xl:top-0 xl:h-dvh xl:max-h-none xl:w-[30rem] xl:rounded-none' : '';

  return (
    <dialog
      ref={ref}
      data-testid={testId}
      aria-labelledby={`${testId ?? title}-title`}
      onClose={handleClose}
      className={`fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none overflow-hidden rounded-t-xl border border-border bg-surface-raised p-0 text-text backdrop:bg-black/60 ${wide}`}
    >
      {open ? (
        <div className="flex max-h-[85dvh] flex-col xl:max-h-dvh">
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <h2 id={`${testId ?? title}-title`} className="text-base font-semibold">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 min-w-11 rounded-md border border-border px-3 text-sm hover:bg-surface"
            >
              Close
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        </div>
      ) : null}
    </dialog>
  );
}
