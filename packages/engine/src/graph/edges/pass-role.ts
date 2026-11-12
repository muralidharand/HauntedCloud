import type { Evidence } from '../model';
import { makeRelationship, type EdgeOverrides } from './common';

/** Identity can pass a role to a service it can create or update. */
export function passRoleEdge(to: string, evidence: Evidence, overrides?: EdgeOverrides) {
  return makeRelationship('pass-role', to, evidence, overrides);
}
