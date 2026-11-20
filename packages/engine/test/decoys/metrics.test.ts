import { describe, expect, it } from 'vitest';
import { gainOf, report } from '../../src/decoys/metrics';

const m = (firstLoggedStep: number | null, firstAlertedStep: number | null) => ({ firstLoggedStep, firstAlertedStep });

describe('decoy metrics report', () => {
  it('lab P2: never seen and no alarm become step 4 and step 4 (gain new, new)', () => {
    expect(report(m(null, null), m(4, 4))).toEqual({ before: m(null, null), after: m(4, 4), gain: { logged: 'new', alerted: 'new' } });
  });

  it('lab P3: first seen stays at 4, the alarm is new at 4', () => {
    expect(report(m(4, null), m(4, 4))).toEqual({ before: m(4, null), after: m(4, 4), gain: { logged: 'same', alerted: 'new' } });
  });

  it('takes the smaller non-null value, so a decoy after a real sighting never moves it later', () => {
    expect(report(m(2, 2), m(4, 4)).after).toEqual(m(2, 2));
    expect(report(m(5, null), m(3, 3))).toMatchObject({ after: m(3, 3), gain: { logged: 'earlier', alerted: 'new' } });
    expect(report(m(null, null), m(null, null))).toMatchObject({ after: m(null, null), gain: { logged: 'same', alerted: 'same' } });
  });

  it('gainOf', () => {
    expect(gainOf(null, 3)).toBe('new');
    expect(gainOf(4, 2)).toBe('earlier');
    expect(gainOf(4, 4)).toBe('same');
    expect(gainOf(2, 4)).toBe('later');
    expect(gainOf(null, null)).toBe('same');
  });
});
