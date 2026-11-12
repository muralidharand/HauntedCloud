import type { Evidence } from '../model';
import { makeRelationship, type EdgeOverrides } from './common';

/** Node contains a usable credential for an identity (for example a key in an env var). */
export function credentialEdge(to: string, evidence: Evidence, overrides?: EdgeOverrides) {
  return makeRelationship('credential', to, evidence, overrides);
}
