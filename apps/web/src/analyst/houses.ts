/**
 * The three built-in sample clouds. The plan files and the answer keys are bundled at build time from
 * fixtures/haunted-houses (nothing is copied into this app); a missing file is a compile error.
 * A house may declare `requiredAccess` in its answer key (access its workloads need); the scan gets it,
 * so the minimal fix set shown here is the one in the key.
 */
import type { RequiredAccess } from '@hauntedcloud/engine';
import asylumKey from '@fixtures/haunted-houses/asylum/expected.json';
import asylumTf from '@fixtures/haunted-houses/asylum/main.tf';
import asylum from '@fixtures/haunted-houses/asylum/plan.json';
import manorKey from '@fixtures/haunted-houses/manor/expected.json';
import manorTf from '@fixtures/haunted-houses/manor/main.tf';
import manor from '@fixtures/haunted-houses/manor/plan.json';
import possessedLabKey from '@fixtures/haunted-houses/possessed-lab/expected.json';
import possessedLabTf from '@fixtures/haunted-houses/possessed-lab/main.tf';
import possessedLab from '@fixtures/haunted-houses/possessed-lab/plan.json';

export type HouseId = 'manor' | 'asylum' | 'possessed-lab';
export type Difficulty = 'easy' | 'medium' | 'hard';

export interface House {
  id: HouseId;
  difficulty: Difficulty;
  plan: object;
  /** The house's main.tf, bundled like plan.json: fixes are diffs against it. Never written back. */
  tf: string;
  /** From the answer key (`requiredAccess`, optional); empty when the key declares none. */
  requiredAccess: readonly RequiredAccess[];
}

const requiredAccessOf = (key: object): readonly RequiredAccess[] => (key as { requiredAccess?: RequiredAccess[] }).requiredAccess ?? [];

export const HOUSES: readonly House[] = [
  { id: 'manor', difficulty: 'easy', plan: manor, tf: manorTf, requiredAccess: requiredAccessOf(manorKey) },
  { id: 'asylum', difficulty: 'medium', plan: asylum, tf: asylumTf, requiredAccess: requiredAccessOf(asylumKey) },
  { id: 'possessed-lab', difficulty: 'hard', plan: possessedLab, tf: possessedLabTf, requiredAccess: requiredAccessOf(possessedLabKey) },
];

export const DEFAULT_HOUSE: HouseId = 'manor';

export function findHouse(id: string): House | undefined {
  return HOUSES.find((h) => h.id === id);
}