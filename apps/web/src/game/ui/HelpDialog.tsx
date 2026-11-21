'use client';
import { useCallback, useEffect, useReducer, useRef, type Dispatch, type KeyboardEvent } from 'react';
import { INTRO_CARDS, TIPS } from './copy';
import { restoreMazeFocus } from './keys';
import { initOnboarding, onboardingReducer, type OnboardingAction, type OnboardingState } from './onboarding';
import { clearFlag, readFlag, STORAGE_KEYS, writeFlag } from './storage';

/** The first-run help state, remembered per browser (the storage module never throws; without storage it lasts one page load). */
export function useOnboarding(): [OnboardingState, Dispatch<OnboardingAction>] {
  const [state, rawDispatch] = useReducer(onboardingReducer, undefined, () => initOnboarding(readFlag(STORAGE_KEYS.introSeen) === '1', readFlag(STORAGE_KEYS.coachSeen) === '1'));
  useEffect(() => {
    if (state.introSeen) writeFlag(STORAGE_KEYS.introSeen, '1');
    else clearFlag(STORAGE_KEYS.introSeen);
  }, [state.introSeen]);
  useEffect(() => {
    if (state.coachDone) writeFlag(STORAGE_KEYS.coachSeen, '1');
    else clearFlag(STORAGE_KEYS.coachSeen);
  }, [state.coachDone]);
  // Replay tutorial clears both flags at once, whatever this page has seen of them.
  const dispatch = useCallback<Dispatch<OnboardingAction>>((action) => {
    if (action.type === 'replay-tutorial') {
      clearFlag(STORAGE_KEYS.introSeen);
      clearFlag(STORAGE_KEYS.coachSeen);
    }
    rawDispatch(action);
  }, []);
  return [state, dispatch];
}

const button = 'min-h-11 rounded-md border border-border bg-surface-raised px-4 text-sm hover:border-accent disabled:cursor-not-allowed disabled:opacity-50';
const primary = 'min-h-11 rounded-md border border-accent bg-accent px-4 text-sm font-semibold text-background hover:bg-accent-hover';

/** The intro cards, with the glossary of every tip and "Replay tutorial". Opened on the first run and by "How to play". */
export function HelpDialog({ state, dispatch }: { state: OnboardingState; dispatch: Dispatch<OnboardingAction> }) {
  const ref = useRef<HTMLDialogElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (state.open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    if (!state.open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    if (wasOpen.current && !state.open) restoreMazeFocus();
    wasOpen.current = state.open;
  }, [state.open]);
  const last = state.card === INTRO_CARDS.length - 1;
  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>): void => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      dispatch({ type: 'next' });
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      dispatch({ type: 'back' });
    }
  };
  return (
    <dialog
      ref={ref}
      aria-labelledby="help-title"
      data-testid="intro-dialog"
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        dispatch({ type: 'skip' });
      }}
      className="m-auto w-[min(32rem,92vw)] rounded-lg border border-border bg-surface p-6 text-text backdrop:bg-black/70"
    >
      {state.open ? (
        <div className="grid gap-4">
          <h2 id="help-title" className="text-sm text-text-muted">
            How to play · card {state.card + 1} of {INTRO_CARDS.length}
          </h2>
          <p className="text-xl font-semibold" data-testid="intro-card" aria-live="polite">
            {INTRO_CARDS[state.card]}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={state.card === 0} onClick={() => dispatch({ type: 'back' })} data-testid="intro-back">
              Back
            </button>
            <button type="button" autoFocus className={primary} onClick={() => dispatch({ type: 'next' })} data-testid="intro-next">
              {last ? 'Start' : 'Next'}
            </button>
            <button type="button" className={button} onClick={() => dispatch({ type: 'skip' })} data-testid="intro-skip">
              Skip
            </button>
          </div>
          <details className="rounded-md border border-border p-2 text-sm" data-testid="glossary">
            <summary className="min-h-11 cursor-pointer py-2">What the words on screen mean</summary>
            <dl className="mt-2 grid max-h-64 gap-2 overflow-auto">
              {TIPS.map((tip) => (
                <div key={tip.id}>
                  <dt className="font-semibold">{tip.name}</dt>
                  <dd className="text-text-muted">
                    {tip.meaning}
                    {tip.cloud === '' ? '' : ` In the cloud: ${tip.cloud}`}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
          <div>
            <button type="button" className={button} onClick={() => dispatch({ type: 'replay-tutorial' })} data-testid="replay-tutorial">
              Replay tutorial
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
