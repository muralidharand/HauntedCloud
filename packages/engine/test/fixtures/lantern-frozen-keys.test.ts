// Frozen snapshot guard (lantern-traps, task 1.3): the only change the spec may make to an answer key is the
// optional `decoySuggestions` field and notes APPENDED after the original ones. Every other field, and every
// original note (same text, same order), must equal its content before the spec started (pre-lantern-keys.json).
// See .kiro/steering/decoys.md and haunted-houses.md.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HOUSES, readHouse, type AnswerKey } from './helpers.js';

type Key = Record<string, unknown> & { notes: string[]; attackPaths: Array<Record<string, unknown> & { logged: Array<boolean | null> }> };

const frozen = JSON.parse(readFileSync(fileURLToPath(new URL('./pre-lantern-keys.json', import.meta.url)), 'utf8')) as Record<string, Key>;

const PATH_FIELDS = ['id', 'nodes', 'edgeKinds', 'totalWeight', 'logged', 'stealth', 'label'] as const;
const TOP_FIELDS = ['house', 'difficulty', 'entryPoints', 'crownJewels', 'attackPaths', 'chokePoints', 'requiredAccess', 'minimalFixSet', 'notes'] as const;

const firstTrue = (logged: ReadonlyArray<boolean | null>): number | null => {
  const i = logged.indexOf(true);
  return i < 0 ? null : i + 1;
};

/** Every way `current` differs from `before`, ignoring only `decoySuggestions` and notes appended after the originals. */
function violations(current: Key, before: Key): string[] {
  const out: string[] = [];
  for (const field of TOP_FIELDS) {
    if (field === 'notes') continue;
    if (JSON.stringify(current[field]) !== JSON.stringify(before[field])) out.push(`field ${field} changed`);
  }
  const extra = Object.keys(current).filter((k) => k !== 'decoySuggestions' && !(k in before));
  for (const k of extra) out.push(`unexpected new field ${k}`);
  const missing = Object.keys(before).filter((k) => !(k in current));
  for (const k of missing) out.push(`field ${k} removed`);
  if (current.attackPaths.length !== before.attackPaths.length) out.push('attackPaths length changed');
  before.attackPaths.forEach((p, i) => {
    const c = current.attackPaths[i];
    for (const f of PATH_FIELDS) if (JSON.stringify(c?.[f]) !== JSON.stringify(p[f])) out.push(`attackPaths[${i}].${f} changed`);
    if (c !== undefined && firstTrue(c.logged) !== firstTrue(p.logged)) out.push(`attackPaths[${i}] firstLoggedStep changed`);
  });
  if (current.notes.length < before.notes.length) out.push('original notes removed');
  before.notes.forEach((note, i) => {
    if (current.notes[i] !== note) out.push(`original note ${i} changed or reordered`);
  });
  return out;
}

describe('answer keys keep every field and original note they had before lantern-traps', () => {
  it.each(HOUSES)('%s', (house) => {
    const key = readHouse(house).expected as unknown as Key;
    expect(violations(key, frozen[house]!)).toEqual([]);
    // Same comparison with the strict deep-equal of everything except the two allowed additions.
    const { notes, ...withDecoys } = key;
    const rest: Record<string, unknown> = { ...withDecoys };
    delete rest['decoySuggestions'];
    const { notes: frozenNotes, ...frozenRest } = frozen[house]!;
    expect(rest).toEqual(frozenRest);
    expect(notes.slice(0, frozenNotes.length)).toEqual(frozenNotes);
  });

  it.each(HOUSES)('%s: firstLoggedStep derived from each path logged list equals the frozen snapshot', (house) => {
    const key = readHouse(house).expected as unknown as AnswerKey;
    const derived = key.attackPaths.map((p) => firstTrue(p.logged));
    expect(derived).toEqual(frozen[house]!.attackPaths.map((p) => firstTrue(p.logged)));
  });
});

describe('the frozen-key check fails on a changed copy (negative checks on in-memory copies, never the real key)', () => {
  const base = () => structuredClone(frozen['possessed-lab']!);
  const clean = () => {
    const k = base();
    k.notes.push('an appended note is allowed');
    (k as Record<string, unknown>).decoySuggestions = [];
    return k;
  };

  it('accepts only the two allowed additions', () => {
    expect(violations(clean(), frozen['possessed-lab']!)).toEqual([]);
  });
  it.each<[string, (k: Key) => void]>([
    ['a removed original note', (k) => void k.notes.shift()],
    ['a reordered original note', (k) => void k.notes.splice(0, 2, k.notes[1]!, k.notes[0]!)],
    ['a changed original note', (k) => void (k.notes[0] = `${k.notes[0]}!`)],
    ['a changed logged value', (k) => void (k.attackPaths[2]!.logged[3] = false)],
    ['a changed stealth', (k) => void (k.attackPaths[0]!.stealth = 0.99)],
    ['a changed label', (k) => void (k.attackPaths[0]!.label = null)],
    ['a changed totalWeight', (k) => void (k.attackPaths[0]!.totalWeight = 99)],
    ['a removed path', (k) => void k.attackPaths.pop()],
    ['a removed choke point', (k) => void (k.chokePoints as unknown[]).pop()],
    ['a changed fixCost', (k) => void ((k.minimalFixSet as Array<{ fixCost: number }>)[0]!.fixCost = 5)],
    ['a removed requiredAccess', (k) => void delete k.requiredAccess],
    ['a removed crown jewel', (k) => void (k.crownJewels as unknown[]).pop()],
    ['a removed entry point', (k) => void (k.entryPoints as unknown[]).pop()],
    ['a changed difficulty', (k) => void (k.difficulty = 'easy')],
  ])('%s', (_name, mutate) => {
    const k = clean();
    mutate(k);
    expect(violations(k, frozen['possessed-lab']!).length).toBeGreaterThan(0);
  });
});
