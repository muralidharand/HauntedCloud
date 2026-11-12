import type { Evidence } from '../model';
import { makeRelationship, type EdgeOverrides } from './common';

/** Network reachability (security group, NACL or route allows traffic). */
export function networkEdge(to: string, evidence: Evidence, overrides?: EdgeOverrides) {
  return makeRelationship('network', to, evidence, overrides);
}
