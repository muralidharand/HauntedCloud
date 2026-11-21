/**
 * First-run help: the intro cards and the Manor coach marks. Pure state; the component stores the two "done" flags.
 * Nothing here touches the Model: the facts it reads (`CoachFacts`) are copied from Model state by the caller.
 */
import { COACH_MARKS, INTRO_CARDS } from './copy';

export interface OnboardingState {
  /** The intro dialog is open. */
  open: boolean;
  /** Which of the three cards is showing. */
  card: number;
  introSeen: boolean;
  coachDone: boolean;
  /** Index of the first coach mark that has not been dismissed (4 = all done). */
  nextMark: number;
}

export type OnboardingAction =
  | { type: 'open-intro' }
  | { type: 'next' }
  | { type: 'back' }
  | { type: 'skip' }
  | { type: 'dismiss-mark'; index: number }
  | { type: 'skip-coach' }
  | { type: 'replay-tutorial' };

export const initOnboarding = (introSeen: boolean, coachDone: boolean): OnboardingState => ({
  open: !introSeen,
  card: 0,
  introSeen,
  coachDone,
  nextMark: coachDone ? COACH_MARKS.length : 0,
});

export function onboardingReducer(state: OnboardingState, action: OnboardingAction): OnboardingState {
  const last = INTRO_CARDS.length - 1;
  switch (action.type) {
    case 'open-intro':
      return { ...state, open: true, card: 0 };
    case 'next':
      return state.card < last ? { ...state, card: state.card + 1 } : { ...state, open: false, introSeen: true };
    case 'back':
      return { ...state, card: Math.max(0, state.card - 1) };
    case 'skip':
      return { ...state, open: false, introSeen: true };
    case 'dismiss-mark': {
      if (action.index !== state.nextMark) return state; // only the mark on screen can be dismissed
      const nextMark = state.nextMark + 1;
      return { ...state, nextMark, coachDone: nextMark >= COACH_MARKS.length };
    }
    case 'skip-coach':
      return { ...state, nextMark: COACH_MARKS.length, coachDone: true };
    case 'replay-tutorial':
      return { open: true, card: 0, introSeen: false, coachDone: false, nextMark: 0 };
  }
}

/** What the coach marks need to know (copied from the Model by the caller). */
export interface CoachFacts {
  isManor: boolean;
  introOpen: boolean;
  status: 'choosing' | 'playing' | 'won' | 'stuck';
  hasKey: boolean;
  pumpkinRevealed: boolean;
  /** "Now seal it" is on the win card. */
  sealAvailable: boolean;
}

/** A mark's moment has come (its element exists). */
const eligible = (index: number, f: CoachFacts): boolean => {
  switch (index) {
    case 0: return f.status === 'choosing';
    case 1: return f.hasKey;
    case 2: return f.pumpkinRevealed;
    case 3: return f.status === 'won' && f.sealAvailable;
    default: return false;
  }
};
/** A mark whose moment has passed is dropped (the player got ahead of it). */
const obsolete = (index: number, f: CoachFacts): boolean => {
  switch (index) {
    case 0: return f.status !== 'choosing';
    case 1: return f.pumpkinRevealed || f.status === 'won';
    case 2: return f.status === 'won';
    default: return false;
  }
};

/** The mark index to show now, or null. Only Manor, only after the intro, only the first pending mark whose moment has come. */
export function visibleMark(state: OnboardingState, facts: CoachFacts): number | null {
  if (!facts.isManor || facts.introOpen || state.open || state.coachDone) return null;
  let index = state.nextMark;
  while (index < COACH_MARKS.length && obsolete(index, facts)) index++;
  if (index >= COACH_MARKS.length) return null;
  return eligible(index, facts) ? index : null;
}
