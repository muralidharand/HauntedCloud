import { describe, expect, it } from 'vitest';
import { initOnboarding, onboardingReducer, visibleMark, type CoachFacts, type OnboardingAction } from './onboarding';

const run = (actions: OnboardingAction[], from = initOnboarding(false, false)) => actions.reduce(onboardingReducer, from);
const facts = (over: Partial<CoachFacts> = {}): CoachFacts => ({ isManor: true, introOpen: false, status: 'choosing', hasKey: false, pumpkinRevealed: false, sealAvailable: false, ...over });

describe('intro', () => {
  it('opens on a first run and not when it was seen', () => {
    expect(initOnboarding(false, false).open).toBe(true);
    expect(initOnboarding(true, false).open).toBe(false);
  });
  it('goes through the three cards and is seen after the last', () => {
    let s = initOnboarding(false, false);
    s = onboardingReducer(s, { type: 'next' });
    s = onboardingReducer(s, { type: 'next' });
    expect(s).toMatchObject({ open: true, card: 2, introSeen: false });
    s = onboardingReducer(s, { type: 'back' });
    expect(s.card).toBe(1);
    s = run([{ type: 'next' }, { type: 'next' }], s);
    expect(s).toMatchObject({ open: false, introSeen: true });
  });
  it('skip closes and marks it seen; back stops at the first card', () => {
    expect(run([{ type: 'skip' }])).toMatchObject({ open: false, introSeen: true });
    expect(run([{ type: 'back' }]).card).toBe(0);
  });
  it('reopening shows card 1 again and does not unmark it as seen', () => {
    const s = run([{ type: 'skip' }, { type: 'open-intro' }]);
    expect(s).toMatchObject({ open: true, card: 0, introSeen: true });
  });
  it('replay tutorial resets the intro and the coach marks', () => {
    const done = run([{ type: 'skip' }, { type: 'skip-coach' }]);
    expect(done.coachDone).toBe(true);
    expect(onboardingReducer(done, { type: 'replay-tutorial' })).toEqual({ open: true, card: 0, introSeen: false, coachDone: false, nextMark: 0 });
  });
});

describe('coach marks', () => {
  const seen = () => initOnboarding(true, false);
  it('show in order, each when its moment comes, on Manor only, never over the intro', () => {
    let s = seen();
    expect(visibleMark(s, facts())).toBe(0);
    expect(visibleMark(s, facts({ isManor: false }))).toBeNull();
    expect(visibleMark(initOnboarding(false, false), facts())).toBeNull();
    expect(visibleMark(s, facts({ introOpen: true }))).toBeNull();
    s = onboardingReducer(s, { type: 'dismiss-mark', index: 0 });
    expect(visibleMark(s, facts({ status: 'playing' }))).toBeNull(); // no key yet
    expect(visibleMark(s, facts({ status: 'playing', hasKey: true }))).toBe(1);
    s = onboardingReducer(s, { type: 'dismiss-mark', index: 1 });
    expect(visibleMark(s, facts({ status: 'playing', hasKey: true }))).toBeNull(); // pumpkin not revealed yet
    expect(visibleMark(s, facts({ status: 'playing', hasKey: true, pumpkinRevealed: true }))).toBe(2);
    s = onboardingReducer(s, { type: 'dismiss-mark', index: 2 });
    expect(visibleMark(s, facts({ status: 'won', sealAvailable: true }))).toBe(3);
    expect(visibleMark(s, facts({ status: 'won', sealAvailable: false }))).toBeNull();
    s = onboardingReducer(s, { type: 'dismiss-mark', index: 3 });
    expect(s.coachDone).toBe(true);
    expect(visibleMark(s, facts({ status: 'won', sealAvailable: true }))).toBeNull();
  });
  it('drops a mark whose moment passed (the player got ahead of it)', () => {
    const s = seen();
    // Entered the door without dismissing mark 0: it is dropped, and the key mark comes when there is a key.
    expect(visibleMark(s, facts({ status: 'playing' }))).toBeNull();
    expect(visibleMark(s, facts({ status: 'playing', hasKey: true, pumpkinRevealed: true }))).toBe(1);
    // Won before seeing the key and the pumpkin: only the seal mark is left.
    expect(visibleMark(s, facts({ status: 'won', sealAvailable: true }))).toBe(3);
  });
  it('ignores a dismissal of a mark already passed, and skip ends them all', () => {
    const s = onboardingReducer(seen(), { type: 'dismiss-mark', index: 1 });
    expect(s.nextMark).toBe(2);
    expect(onboardingReducer(s, { type: 'dismiss-mark', index: 0 })).toBe(s);
    const done = onboardingReducer(s, { type: 'skip-coach' });
    expect(done.coachDone).toBe(true);
    expect(visibleMark(done, facts())).toBeNull();
  });
  it('a stored "done" gives no marks', () => {
    expect(visibleMark(initOnboarding(true, true), facts())).toBeNull();
  });
});
