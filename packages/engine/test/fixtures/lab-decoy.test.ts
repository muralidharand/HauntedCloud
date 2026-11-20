// Fixture test for the decoy suggestion (lantern-traps task 9): the engine's suggestion for the residual step of the
// Possessed Lab is compared with the HAND-DERIVED key (decoySuggestions), field by field. A mismatch is reported to
// the user (house, step, field, key value, engine value) and is never fixed by editing the key, a rule or the engine.
import { describe, expect, it } from 'vitest';
import { engineFields, listHouses, readKeyText, scanHouse } from '../../scripts/house-answers';
import { proposeDecoys } from '../../src/decoys/propose';
import type { DecoySuggestion } from '../../src/decoys/suggestion-types';
import { proposeFixes } from '../../src/remediation';
import { contextFromRaw, loadHouse } from '../remediation/helpers';
import type { AnswerKey, DecoySuggestionKey } from './helpers.js';

const keyOf = (house: string): AnswerKey => JSON.parse(readKeyText(house)) as AnswerKey;

/** `from>to>kind` of a residual step (or `from|to`) as the `from|to` step key of the decoy placement. */
const stepOf = (residualKey: string): string => residualKey.split('>').slice(0, 2).join('|');

function fixAll(house: string) {
  const loaded = loadHouse(house);
  const ctx = contextFromRaw(loaded.raw, loaded, loaded.requiredAccess, loaded.tf);
  return { ctx, plan: proposeFixes(ctx, { kind: 'fixSet' }) };
}

/** Every difference between the key and the engine, as `house step field: key X, engine Y`. */
function differences(house: string, step: string, want: DecoySuggestionKey, got: DecoySuggestion): string[] {
  const out: string[] = [];
  const check = (field: string, key: unknown, engine: unknown) => {
    if (JSON.stringify(key) !== JSON.stringify(engine)) out.push(`${house} ${step} ${field}: key ${JSON.stringify(key)}, engine ${JSON.stringify(engine)}`);
  };
  check('kind', want.kind, got.kind);
  check('holder', want.holder, got.holder);
  check('name', want.name, got.name);
  check('decoyNode', want.decoyNode, got.decoyNode);
  check('status', want.status, got.status);
  check('paths (ids, in order)', want.paths.map((p) => p.id), got.paths.map((p) => p.id));
  for (const w of want.paths) {
    const g = got.paths.find((p) => p.id === w.id);
    if (g === undefined) continue;
    check(`${w.id} decoyRoute`, w.decoyRoute, g.decoyRoute);
    check(`${w.id} loggedRoute`, w.loggedRoute, g.loggedRoute);
    check(`${w.id} before.firstLoggedStep`, w.before.firstLoggedStep, g.before.firstLoggedStep);
    check(`${w.id} before.firstAlertedStep`, w.before.firstAlertedStep, g.before.firstAlertedStep);
    check(`${w.id} after.firstLoggedStep`, w.after.firstLoggedStep, g.after.firstLoggedStep);
    check(`${w.id} after.firstAlertedStep`, w.after.firstAlertedStep, g.after.firstAlertedStep);
  }
  return out;
}

describe('possessed-lab: the engine reproduces the hand-derived decoy suggestion', () => {
  const key = keyOf('possessed-lab');
  const { ctx, plan } = fixAll('possessed-lab');

  it('fix-all leaves exactly the residual steps the key has a suggestion for', () => {
    expect(plan.residual.map((r) => stepOf(r.key))).toEqual((key.decoySuggestions ?? []).map((s) => s.step));
  });

  it('the suggestion for each residual step equals the key, field by field', () => {
    const mismatches: string[] = [];
    for (const want of key.decoySuggestions ?? []) {
      const found = proposeDecoys(ctx, want.step);
      const got = found.find((s) => s.kind === want.kind);
      if (got === undefined) {
        mismatches.push(`possessed-lab ${want.step} kind: key ${want.kind}, engine ${JSON.stringify(found.map((s) => s.kind))}`);
        continue;
      }
      mismatches.push(...differences('possessed-lab', want.step, want, got));
    }
    expect(mismatches).toEqual([]);
  });

  it('the residual step offers the decoy as an available mitigation', () => {
    const decoy = plan.residual[0]?.mitigations.find((m) => m.kind === 'decoy');
    expect(decoy).toMatchObject({ available: true, ref: 'decoy-secret' });
  });
});

describe.each(['manor', 'asylum'])('%s: no residual step, no suggestion', (house) => {
  it('fix-all leaves no residual step and the key lists no suggestion', () => {
    expect(fixAll(house).plan.residual).toEqual([]);
    expect(keyOf(house).decoySuggestions).toBeUndefined();
  });
});

describe.each(listHouses())('%s: attack paths, choke points and fix sets are unchanged by the spec', (house) => {
  it('the engine still reproduces every engine-owned field of the key (paths, logged, stealth, label, choke points, fix set)', () => {
    const key = keyOf(house);
    const fields = engineFields(scanHouse(house));
    const strip = (edges: Array<{ from: string; to: string; kind: string; closesPaths: string[]; fixCost: number }>) =>
      edges.map((e) => ({ from: e.from, to: e.to, kind: e.kind, closesPaths: e.closesPaths, fixCost: e.fixCost }));
    expect(fields.entryPoints).toEqual(key.entryPoints);
    expect(fields.crownJewels).toEqual(key.crownJewels);
    expect(fields.attackPaths).toEqual(key.attackPaths);
    expect(strip(fields.chokePoints)).toEqual(strip(key.chokePoints));
    expect(strip(fields.minimalFixSet)).toEqual(strip(key.minimalFixSet));
  });

  it('the scan result of the house lists no decoy (the houses carry none)', () => {
    expect(scanHouse(house).decoys).toEqual([]);
  });
});
