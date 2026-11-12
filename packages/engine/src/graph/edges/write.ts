import type { Evidence } from '../model';
import { makeRelationship, type EdgeOverrides } from './common';

/** Identity can modify data or compute. */
export function writeEdge(to: string, evidence: Evidence, overrides?: EdgeOverrides) {
  return makeRelationship('write', to, evidence, overrides);
}
