// Fixture tests for detection coverage (task 8.3): the engine's `logged`, `stealth` and `label` per path
// are compared with the HAND-DERIVED answer keys. A mismatch is reported (house, path, step) and is never
// fixed by editing the key or by shaping a rule: see haunted-houses.md, "Detection coverage per path".
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { listHouses, readKeyText, scanHouse } from '../../scripts/house-answers';
import { labelOf, stealthOf, type AnswerKey } from '../fixtures/helpers';

const keyOf = (house: string): AnswerKey => JSON.parse(readKeyText(house)) as AnswerKey;
const houses = listHouses();

describe('detection coverage of the haunted houses', () => {
  it('discovers the three houses', () => {
    expect(houses).toEqual(['asylum', 'manor', 'possessed-lab']);
  });

  describe.each(houses)('%s: the engine reproduces the hand-derived key', (house) => {
    const result = scanHouse(house);
    const key = keyOf(house);

    it('has the same paths in the same order', () => {
      expect(result.attackPaths.map((p) => p.id)).toEqual(key.attackPaths.map((p) => p.id));
    });

    it('logged per step, stealth and label equal the key', () => {
      key.attackPaths.forEach((want, i) => {
        const got = result.detection.paths[i]!;
        want.logged.forEach((value, step) => {
          const s = got.steps[step]!;
          expect(s.logged, `${house} ${want.id} step ${step} (${s.from} -${s.kind}-> ${s.to}): logged (reason ${s.reason})`).toBe(value);
        });
        expect(got.steps).toHaveLength(want.logged.length);
        expect(Math.round(got.stealth * 100) / 100, `${house} ${want.id}: stealth`).toBe(want.stealth);
        expect(got.label, `${house} ${want.id}: label`).toBe(want.label);
        // firstLoggedStep is derived from the key's logged list (it is not a field of the key).
        const first = want.logged.indexOf(true);
        expect(got.firstLoggedStep, `${house} ${want.id}: firstLoggedStep`).toBe(first < 0 ? null : first + 1);
        // The path step values equal the detection result.
        expect(result.attackPaths[i]!.steps.map((s) => s.logged), `${house} ${want.id}: steps[].logged`).toEqual(want.logged);
      });
    });

    it('the key is internally consistent (stealth and label follow from logged)', () => {
      for (const p of key.attackPaths) {
        expect(p.stealth, `${p.id}: stealth`).toBe(stealthOf(p.logged));
        expect(p.label, `${p.id}: label`).toBe(labelOf(p.logged));
      }
    });
  });

  it('all three states (true, false, null) appear across the keys', () => {
    const values = new Set(houses.flatMap((h) => keyOf(h).attackPaths.flatMap((p) => p.logged)));
    expect(values).toEqual(new Set([true, false, null]));
  });

  it('the Asylum paths are first seen at their last step (the secret read: step 5 of 5, step 5 of 6)', () => {
    const paths = scanHouse('asylum').detection.paths;
    expect(paths.map((p) => [p.firstLoggedStep, p.steps.length])).toEqual([[5, 5], [5, 6]]);
  });

  it('the Asylum paths are first seen at their last step (step 5 of 5, step 5 of 6)', () => {
    const paths = scanHouse('asylum').detection.paths;
    expect(paths.map((p) => [p.firstLoggedStep, p.steps.length])).toEqual([[5, 5], [5, 6]]);
  });

  it('the Manor final S3 read is unlogged and the path is not silent end to end (runs-as is unknown)', () => {
    const [p] = keyOf('manor').attackPaths;
    expect(p!.logged).toEqual([false, null, false]);
    expect(p!.label).toBe('visibility unknown');
  });

  it('every other field of every key equals its content before detection (frozen snapshot)', () => {
    const frozen = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/pre-detection-keys.json', import.meta.url)), 'utf8')) as Record<string, Record<string, unknown> & { attackPaths: Array<Record<string, unknown>> }>;
    for (const house of houses) {
      const key = keyOf(house) as unknown as Record<string, unknown> & { attackPaths: Array<Record<string, unknown>> };
      // lantern-traps adds only the optional `decoySuggestions` field and appended notes (guarded by lantern-frozen-keys.test.ts).
      const withoutDecoys: Record<string, unknown> = { ...key };
      delete withoutDecoys['decoySuggestions'];
      const frozenNotes = (frozen[house] as unknown as { notes: string[] }).notes;
      const stripped = {
        ...withoutDecoys,
        notes: (key.notes as string[]).slice(0, frozenNotes.length),
        attackPaths: key.attackPaths.map((p) => {
          const copy = { ...p };
          delete copy.logged;
          delete copy.stealth;
          delete copy.label;
          return copy;
        }),
      };
      expect(stripped, house).toEqual(frozen[house]);
    }
  });
});
