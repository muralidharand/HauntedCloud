import type { Evidence } from '../model';
import { makeRelationship, type EdgeOverrides } from './common';

/** Identity or AI can call a function or agent. */
export function invokeEdge(to: string, evidence: Evidence, overrides?: EdgeOverrides) {
  return makeRelationship('invoke', to, evidence, overrides);
}
