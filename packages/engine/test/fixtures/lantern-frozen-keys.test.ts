// Frozen snapshot guard (lantern-traps, task 1.3): the only change the spec may make to an answer key is the
// optional `decoySuggestions` field (and a `notes` line explaining it). Every other field must equal its content
// before the spec started (pre-lantern-keys.json). See .kiro/steering/decoys.md and haunted-houses.md.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HOUSES, readHouse } from './helpers.js';

const frozen = JSON.parse(readFileSync(fileURLToPath(new URL('./pre-lantern-keys.json', import.meta.url)), 'utf8')) as Record<
  string,
  Record<string, unknown> & { notes: string[] }
>;

describe('answer keys keep every field they had before lantern-traps', () => {
  it.each(HOUSES)('%s', (house) => {
    const key = readHouse(house).expected as unknown as Record<string, unknown> & { notes: string[] };
    const { decoySuggestions: _decoySuggestions, notes, ...rest } = key;
    const { notes: frozenNotes, ...frozenRest } = frozen[house]!;
    expect(rest).toEqual(frozenRest);
    // Notes may only gain lines; the original lines stay as they were, in order.
    expect(notes.slice(0, frozenNotes.length)).toEqual(frozenNotes);
  });
});
