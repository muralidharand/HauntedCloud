/**
 * Detection coverage types (.kiro/steering/detection-coverage.md). Strict zod schemas; the
 * facts schemas live in `facts-types.ts` (no graph imports) and are re-exported here.
 * No Node-only APIs.
 */
import { z } from 'zod';
import { EdgeKindSchema } from '../graph/model';

export * from './facts-types';

export const SourceIdSchema = z.enum(['cloudtrail-mgmt', 'cloudtrail-data', 'vpc-flow', 'apigw-access', 'bedrock-invocation']);
export type SourceId = z.infer<typeof SourceIdSchema>;

export const ReasonSchema = z.enum([
  'covered',
  'no-source',
  'source-disabled',
  'scope-mismatch',
  'region-unknown',
  'unverified-mapping',
  'unknown-config',
  'external-config',
]);
export type Reason = z.infer<typeof ReasonSchema>;

export const EdgeDetectionSchema = z
  .object({
    /** `from|kind|to`. */
    key: z.string(),
    logged: z.boolean().nullable(),
    /** Log sources that record the edge; empty unless `logged` is true. Sorted. */
    sources: z.array(SourceIdSchema),
    /** GuardDuty finding families that may fire. Sorted. Never changes `logged`. */
    alerts: z.array(z.string()),
    reason: ReasonSchema,
  })
  .strict();
export type EdgeDetection = z.infer<typeof EdgeDetectionSchema>;

/**
 * Alerted means someone is told (decoys.md, "Two metrics per path"): a wired decoy alarm, or a verified GuardDuty row.
 * It never substitutes for `logged` and never changes stealth, the label or `firstLoggedStep`.
 */
export const StepAlertSchema = z.union([
  z.object({ basis: z.literal('alarm') }).strict(),
  z.object({ basis: z.literal('may-alert'), families: z.array(z.string()) }).strict(),
]);
export type StepAlert = z.infer<typeof StepAlertSchema>;

export const AlertBasisSchema = z.enum(['alarm', 'may-alert']);
export type AlertBasis = z.infer<typeof AlertBasisSchema>;

/** Decoy nodes the path result may score as alarms: node id -> whether the decoy's alert route is wired (true, false, null = unknown). */
export type DecoyAlarmMap = ReadonlyMap<string, { alertWired: boolean | null }>;

export const StepDetectionSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    /** Kind of the primary edge. */
    kind: EdgeKindSchema,
    logged: z.boolean().nullable(),
    sources: z.array(SourceIdSchema),
    alerts: z.array(z.string()),
    /** Set when the step raises an alert: a wired decoy alarm or GuardDuty `alerts`. */
    alert: StepAlertSchema.nullable(),
    reason: ReasonSchema,
  })
  .strict();
export type StepDetection = z.infer<typeof StepDetectionSchema>;

export const PathDetectionSchema = z
  .object({
    id: z.string(),
    /** silentSteps / steps, 0 to 1, not rounded. */
    stealth: z.number().min(0).max(1),
    loggedSteps: z.number().int().min(0),
    silentSteps: z.number().int().min(0),
    unknownSteps: z.number().int().min(0),
    label: z.enum(['silent end to end', 'visibility unknown', 'partly visible']).nullable(),
    /** 1-based index of the first step with logged = true, or null. Not part of the answer keys. */
    firstLoggedStep: z.number().int().min(1).nullable(),
    /** 1-based index of the first step whose `alert` is set, or null. Not part of the answer keys. */
    firstAlertedStep: z.number().int().min(1).nullable(),
    /** Basis of the alert at `firstAlertedStep` (`alarm` wins at the same step), or null. */
    firstAlertedBasis: AlertBasisSchema.nullable(),
    steps: z.array(StepDetectionSchema),
  })
  .strict();
export type PathDetection = z.infer<typeof PathDetectionSchema>;

export const DetectionResultSchema = z
  .object({
    edges: z.array(EdgeDetectionSchema),
    paths: z.array(PathDetectionSchema),
  })
  .strict();
export type DetectionResult = z.infer<typeof DetectionResultSchema>;
