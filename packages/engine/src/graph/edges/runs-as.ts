import type { Evidence } from '../model';
import { runsAsWeight, type ImdsMode } from '../weights';
import { makeRelationship, type EdgeOverrides } from './common';

/**
 * Compute runs with this identity. The weight follows the IMDS mode
 * (v1 = 1, v2-required = 3, unknown = default) unless `overrides.weight` is given.
 */
export function runsAsEdge(
  to: string,
  evidence: Evidence,
  imds: ImdsMode = 'unknown',
  overrides: EdgeOverrides = {},
) {
  return makeRelationship('runs-as', to, evidence, {
    ...overrides,
    weight: overrides.weight ?? runsAsWeight(imds),
  });
}
