/**
 * The three built-in sample clouds. The plan files are bundled at build time from
 * fixtures/haunted-houses (nothing is copied into this app); a missing file is a compile error.
 */
import asylum from '@fixtures/haunted-houses/asylum/plan.json';
import manor from '@fixtures/haunted-houses/manor/plan.json';
import possessedLab from '@fixtures/haunted-houses/possessed-lab/plan.json';

export type HouseId = 'manor' | 'asylum' | 'possessed-lab';
export type Difficulty = 'easy' | 'medium' | 'hard';

export interface House {
  id: HouseId;
  difficulty: Difficulty;
  plan: object;
}

export const HOUSES: readonly House[] = [
  { id: 'manor', difficulty: 'easy', plan: manor },
  { id: 'asylum', difficulty: 'medium', plan: asylum },
  { id: 'possessed-lab', difficulty: 'hard', plan: possessedLab },
];

export const DEFAULT_HOUSE: HouseId = 'manor';

export function findHouse(id: string): House | undefined {
  return HOUSES.find((h) => h.id === id);
}
