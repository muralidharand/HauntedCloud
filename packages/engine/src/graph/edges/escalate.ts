import type { Evidence } from '../model';
import { makeRelationship, type EdgeOverrides } from './common';

/** Identity can grant itself more permissions. */
export function escalateEdge(to: string, evidence: Evidence, overrides?: EdgeOverrides) {
  return makeRelationship('escalate', to, evidence, overrides);
}
