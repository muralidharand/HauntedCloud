import type { Evidence } from '../model';
import { makeRelationship, type EdgeOverrides } from './common';

/** Untrusted input can steer an AI node. */
export function promptEdge(to: string, evidence: Evidence, overrides?: EdgeOverrides) {
  return makeRelationship('prompt', to, evidence, overrides);
}
