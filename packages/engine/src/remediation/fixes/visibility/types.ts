/**
 * Visibility fixes (.kiro/steering/detection-coverage.md, "Visibility fixes"): hardening that adds logging so a
 * silent step becomes `logged = true`. They answer a silent step, not a fix cost rule, so they are not
 * `FixGenerator`s: they share the draft, the patch ops, the parameters and the renderers of the framework, and are
 * never part of a fix set. A candidate is offered only when the evaluator says the step becomes `true` after the
 * edit (there is no generator for a row that cannot prove `true`).
 *
 * No Node-only APIs.
 */
import type { Edge, Node } from '../../../graph/model';
import type { RemediationContext } from '../../context';
import type { GeneratorDraft } from '../types';

export interface VisibilityTarget {
  from: Node;
  to: Node;
  /** The edges of the step that are not logged (`logged === false`), sorted by kind. */
  edges: readonly Edge[];
}

export interface VisibilityCandidate {
  generator: string;
  /** 1 edit an existing resource, 2 enable a disabled one, 3 create a resource. */
  tier: 1 | 2 | 3;
  newResources: number;
  draft: GeneratorDraft;
}

export const VISIBILITY_GENERATOR_IDS = [
  'apigw-stage-access-log',
  'flow-log-add',
  'trail-data-events-dynamodb',
  'trail-data-events-lambda',
  'trail-data-events-s3',
  'trail-enable-logging',
] as const;
export type VisibilityGeneratorId = (typeof VISIBILITY_GENERATOR_IDS)[number];

export interface VisibilityGenerator {
  id: VisibilityGeneratorId;
  resourceTypes: readonly string[];
  /** One plain sentence: what the change is. */
  change: string;
  propose(ctx: RemediationContext, target: VisibilityTarget): VisibilityCandidate[];
}
