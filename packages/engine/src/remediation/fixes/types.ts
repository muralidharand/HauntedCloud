/**
 * The shape every fix generator implements. A generator is a pure function: the same input gives the same
 * output, it reads nothing but its input, it never edits text (the renderers do) and it never mutates anything.
 *
 * No Node-only APIs.
 */
import type { FixEstimate } from '../../analysis/fix-cost';
import type { Edge } from '../../graph/model';
import type { EdgeSource } from '../../parsers/aws/sources';
import type { RawResource } from '../../parsers/types';
import type { RemediationContext } from '../context';
import type { ParameterSpec } from '../parameters';
import type { Op, ParameterDecl, ParameterValue, TextPlan } from '../types';

export interface GeneratorInput {
  ctx: RemediationContext;
  /** The graph edge being closed. */
  edge: Edge;
  /** `estimateFixCost` result for the edge: the FC rule, its fix text and reason. */
  rule: FixEstimate;
  /** One source of the edge (an edge with several sources is offered to the generator once per source). */
  source: EdgeSource;
  /** The resource at `source.address`. */
  raw: RawResource;
}

export interface BuiltFix {
  ops: Op[];
  textPlan: TextPlan[];
  /** One plain-text sentence (may name the values in use). */
  summary: string;
}

export interface GeneratorDraft {
  /** Parts of the proposal id: the edit site, never the parameter values. */
  site: ReadonlyArray<string | number | undefined>;
  /** Address of the resource the edit lands on. */
  target: string;
  /** FC rule id, or `hardening`. */
  rule: string;
  parameters: ParameterSpec[];
  /** Build the ops and the text plan for the given values (a missing or invalid value arrives as its placeholder). */
  build(values: Readonly<Record<string, ParameterValue>>): BuiltFix;
}

/** `not-applicable`: this generator does not handle this source (another one may); the other reasons say why a handled source cannot be edited. */
export type GeneratorResult = { ok: true; draft: GeneratorDraft } | { ok: false; why: 'not-editable' | 'not-splittable' | 'not-applicable' };

/** What the public API exposes about a generator (no functions). */
export interface GeneratorDescriptor {
  id: string;
  /** FC rule ids this generator answers; empty for hardening. */
  rules: readonly string[];
  resourceTypes: readonly string[];
  parameters: readonly ParameterDecl[];
  hardening: boolean;
  /** `fix` closes a path, `hardening` lowers risk, `decoy` adds a trap (never part of a fix set or Fix all). */
  category: 'fix' | 'hardening' | 'decoy';
  /** One plain sentence: what the change is. */
  change: string;
}

export interface FixGenerator extends GeneratorDescriptor {
  applies(edge: Edge, ctx: RemediationContext): boolean;
  propose(input: GeneratorInput): GeneratorResult;
}
