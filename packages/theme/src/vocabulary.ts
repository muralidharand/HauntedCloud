import type { Vocabulary } from '@hauntedcloud/engine';
import { THEME, type ConceptId } from './theme';

/** Plural of each themed name used by the renderers. Singulars come from THEME, never from a second copy. */
const PLURALS: Partial<Record<ConceptId, string>> = {
  entryPoint: 'doors',
  attackPath: 'trails',
  crownJewel: 'pumpkins',
};

/** "Haunted door" + "doors" gives ["haunted door", "haunted doors"]. */
function forms(id: ConceptId): readonly [string, string] {
  const singular = THEME[id].name.toLowerCase();
  const plural = PLURALS[id];
  if (!plural) throw new Error(`No plural for ${id}`);
  const head = singular.slice(0, singular.lastIndexOf(' ') + 1);
  return [singular, `${head}${plural}`];
}

export const HAUNTED_VOCABULARY: Vocabulary = {
  change: 'PR',
  entryPoint: forms('entryPoint'),
  attackPath: forms('attackPath'),
  crownJewel: forms('crownJewel'),
};

/** Same object under a neutral name, so app code can use it without writing a themed word. */
export const THEMED_VOCABULARY: Vocabulary = HAUNTED_VOCABULARY;
