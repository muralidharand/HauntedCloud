import type { Evidence } from '../model';
import { makeRelationship, type EdgeOverrides } from './common';

/** Identity can read a data store or secret. */
export function readEdge(to: string, evidence: Evidence, overrides?: EdgeOverrides) {
  return makeRelationship('read', to, evidence, overrides);
}
