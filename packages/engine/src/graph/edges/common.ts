import type { EdgeConfidence, EdgeKind, Evidence, NormalizedRelationship } from '../model';

export interface EdgeOverrides {
  technique?: string;
  /** Overrides the per-kind default weight. Must be > 0 and <= 10. */
  weight?: number;
  /** `conditional` when the edge exists only under a condition the engine cannot evaluate. Default `certain`. */
  confidence?: EdgeConfidence;
  logged?: boolean | null;
}

/** Build a relationship. Weight and technique are left to the builder defaults unless overridden. */
export function makeRelationship(
  kind: EdgeKind,
  to: string,
  evidence: Evidence,
  overrides: EdgeOverrides = {},
): NormalizedRelationship {
  const rel: NormalizedRelationship = { to, kind, evidence };
  if (overrides.technique !== undefined) rel.technique = overrides.technique;
  if (overrides.weight !== undefined) rel.weight = overrides.weight;
  if (overrides.confidence !== undefined) rel.confidence = overrides.confidence;
  if (overrides.logged !== undefined) rel.logged = overrides.logged;
  return rel;
}
