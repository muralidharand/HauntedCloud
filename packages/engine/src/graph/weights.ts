/**
 * The ONE place where default edge weights are defined.
 * Must match the table in .kiro/steering/graph-model.md.
 * Rules may override a weight per edge (must stay > 0 and <= 10).
 */
import type { EdgeKind } from './model';

export const DEFAULT_EDGE_WEIGHTS: Readonly<Record<EdgeKind, number>> = {
  network: 1,
  credential: 1,
  read: 1,
  write: 1,
  'runs-as': 2,
  assume: 2,
  invoke: 2,
  'pass-role': 3,
  escalate: 3,
  prompt: 3,
};

export type ImdsMode = 'v1' | 'v2-required' | 'unknown';

/** runs-as weight: IMDSv1 enabled = 1, IMDSv2 required = 3, unknown = default (2). */
export function runsAsWeight(imds: ImdsMode): number {
  if (imds === 'v1') return 1;
  if (imds === 'v2-required') return 3;
  return DEFAULT_EDGE_WEIGHTS['runs-as'];
}

export function defaultWeight(kind: EdgeKind): number {
  return DEFAULT_EDGE_WEIGHTS[kind];
}
