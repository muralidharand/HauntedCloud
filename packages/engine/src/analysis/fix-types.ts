/**
 * Result types of the blast-radius spec: blast radius, leak simulation, choke points and the
 * minimal fix set. Shapes are defined in .kiro/specs/blast-radius/design.md; definitions in
 * .kiro/steering/graph-model.md; costs in .kiro/steering/security-rules.md ("Fix cost rubric").
 * Imports only graph/model (no cycle with analysis/types.ts). No Node-only APIs.
 */
import { z } from 'zod';
import { EdgeKindSchema, EvidenceSchema, NodeTypeSchema } from '../graph/model';

// ---------------------------------------------------------------------------
// Blast radius and leak simulation
// ---------------------------------------------------------------------------

export const BlastNodeSchema = z
  .object({
    node: z.string(),
    type: NodeTypeSchema,
    /** Fewest-edge distance from the start node (>= 1; the start is not listed). */
    hops: z.number().int().min(1),
    sensitivity: z.number(),
    /** Predecessor on a fewest-edge route (smallest id among tied predecessors). */
    via: z.string(),
  })
  .strict();
export type BlastNode = z.infer<typeof BlastNodeSchema>;

export const BlastRadiusSchema = z
  .object({
    start: z.string(),
    /** Sorted by hops ascending, then id (code-unit order). */
    nodes: z.array(BlastNodeSchema),
    /** Plain sum of the sensitivity of the reached nodes (not capped at 1). */
    totalSensitivity: z.number(),
    /** Reached crown jewels, sorted by id. */
    crownJewels: z.array(z.string()),
    /** The `maxHops` option used, or null when unlimited. */
    maxHops: z.number().int().min(1).nullable(),
    /** True when `maxHops` stopped the search while more nodes were reachable. */
    truncated: z.boolean(),
    /** Decoy nodes reached (never counted in `nodes`); present only when at least one decoy is reached. */
    decoyCount: z.number().int().min(1).optional(),
    /** Ids of the decoy nodes reached, sorted; present with `decoyCount`. */
    decoys: z.array(z.string()).optional(),
  })
  .strict();
export type BlastRadius = z.infer<typeof BlastRadiusSchema>;

export const LeakSimulationSchema = BlastRadiusSchema.extend({
  subject: z.object({ id: z.string(), type: NodeTypeSchema }).strict(),
  /** True when the subject is reachable from `internet` over the same edges as the radius. */
  reachableFromInternet: z.boolean(),
  internetHops: z.number().int().min(0).nullable(),
  /** Ids of the current attack paths that contain the subject, in path order. */
  onAttackPaths: z.array(z.string()),
}).strict();
export type LeakSimulation = z.infer<typeof LeakSimulationSchema>;

// ---------------------------------------------------------------------------
// Choke points and the minimal fix set
// ---------------------------------------------------------------------------

/** The fix cost of a candidate with the rule that produced it (rules FC-1 to FC-15). */
export const FixChoiceSchema = z
  .object({
    fixCost: z.number().int().min(1).max(5),
    rule: z.string().regex(/^FC-[1-9][0-9]*$/),
    fix: z.string().min(1),
    reason: z.string().min(1),
  })
  .strict();
export type FixChoice = z.infer<typeof FixChoiceSchema>;

const closes = {
  /** Ids of the current attack paths this candidate closes, in path order. */
  closesPaths: z.array(z.string()),
  closes: z.number().int().min(0),
  /** Total number of current attack paths (Y). */
  of: z.number().int().min(0),
  /** "closes X of Y paths". */
  label: z.string(),
};

/** A Step (all parallel edges of one node pair) as a fix candidate. */
export const ChokeStepSchema = FixChoiceSchema.extend({
  from: z.string(),
  to: z.string(),
  /** Primary kind of the step (the `from>to>kind` key uses it). */
  kind: EdgeKindSchema,
  /** Every edge kind of the step, primary first. */
  kinds: z.array(EdgeKindSchema).min(1),
  /** `edgeKey` of every edge of the step, in the same order as `kinds`. */
  edgeIds: z.array(z.string()).min(1),
  /** Evidence of the primary edge. */
  evidence: EvidenceSchema,
  ...closes,
}).strict();
export type ChokeStep = z.infer<typeof ChokeStepSchema>;

export const ChokeNodeSchema = FixChoiceSchema.extend({
  node: z.string(),
  type: NodeTypeSchema,
  ...closes,
}).strict();
export type ChokeNode = z.infer<typeof ChokeNodeSchema>;

export const ChokePointsSchema = z
  .object({
    edges: z.array(ChokeStepSchema),
    nodes: z.array(ChokeNodeSchema),
    /** Y: the number of current attack paths. */
    totalPaths: z.number().int().min(0),
  })
  .strict();
export type ChokePoints = z.infer<typeof ChokePointsSchema>;

export const MinimalFixSetSchema = z
  .object({
    /** Sorted by `from>to>kind`. */
    steps: z.array(ChokeStepSchema),
    /** Total fix cost of the set. */
    cost: z.number().int().min(0),
    /** The max-flow value in cost units; equals `cost` (min-cut theorem). */
    flow: z.number().int().min(0),
    /**
     * True when no cut avoids the required access (`ScanInput.requiredAccess`): the steps are then the
     * cheapest cut anyway and at least one of them removes access the user said is needed.
     */
    removesRequiredAccess: z.boolean().default(false),
  })
  .strict();
export type MinimalFixSet = z.infer<typeof MinimalFixSetSchema>;

/** Sort key of a step: `from>to>kind` in code-unit order (haunted-houses.md). */
export const stepKey = (step: { from: string; to: string; kind: string }): string => `${step.from}>${step.to}>${step.kind}`;
