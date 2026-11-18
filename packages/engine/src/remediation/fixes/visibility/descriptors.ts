/** Public descriptors of the visibility generators (no functions). */
import { VISIBILITY_GENERATORS } from './select';
import type { VisibilityGeneratorId } from './types';

export interface VisibilityGeneratorDescriptor {
  id: VisibilityGeneratorId;
  resourceTypes: readonly string[];
  change: string;
}

export const VISIBILITY_GENERATOR_DESCRIPTORS: readonly VisibilityGeneratorDescriptor[] = VISIBILITY_GENERATORS.map((g) => ({
  id: g.id,
  resourceTypes: g.resourceTypes,
  change: g.change,
})).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
