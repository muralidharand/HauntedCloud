import type { Evidence } from '../model';
import { makeRelationship, type EdgeOverrides } from './common';

/** Identity can sts:AssumeRole into another identity. */
export function assumeEdge(to: string, evidence: Evidence, overrides?: EdgeOverrides) {
  return makeRelationship('assume', to, evidence, overrides);
}
