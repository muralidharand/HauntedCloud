/**
 * `ChangeReport`: what a change does to the attack paths (result of `diffScans`). Plain security terms.
 * No Node-only APIs.
 */
import { z } from 'zod';
import { AttackPathSchema } from '../analysis/types';

export const SeveritySchema = z.enum(['critical', 'high']);

export const PathChangeSchema = z
  .object({
    /** `nodes.join('>')`. */
    key: z.string(),
    /** From head (new) or base (closed), unchanged. */
    path: AttackPathSchema,
    severity: SeveritySchema,
    detection: z
      .object({
        label: z.enum(['silent end to end', 'visibility unknown', 'partly visible']).nullable(),
        firstLoggedStep: z.number().int().min(1).nullable(),
        stepCount: z.number().int().min(1),
        silentSteps: z.number().int().min(0),
        stealth: z.number().min(0).max(1),
      })
      .strict()
      .nullable(),
    /** Steps with a known line (>= 1), in step order. */
    evidence: z.array(z.object({ step: z.number().int().min(0), file: z.string(), line: z.number().int().min(1) }).strict()),
    /** Indexes of the steps missing from the other graph (base for new, head for closed). */
    newSteps: z.array(z.number().int().min(0)),
  })
  .strict();
export type PathChange = z.infer<typeof PathChangeSchema>;

export const StepChangeSchema = z
  .object({
    /** `from|kind|to`. */
    key: z.string(),
    from: z.string(),
    to: z.string(),
    kind: z.string(),
    before: z.boolean().nullable(),
    after: z.boolean().nullable(),
    /** Evidence of the head edge (the base edge for a restored step); line 0 is unknown. */
    evidence: z.object({ file: z.string(), line: z.number().int().min(0) }).strict(),
    /** Keys of the listed head paths that contain the step. */
    paths: z.array(z.string()),
  })
  .strict();
export type StepChange = z.infer<typeof StepChangeSchema>;

export const ChangeReportSchema = z
  .object({
    version: z.literal(1),
    newEntryPoints: z.array(z.string()),
    closedEntryPoints: z.array(z.string()),
    newlyReachableJewels: z.array(z.string()),
    noLongerReachableJewels: z.array(z.string()),
    newPaths: z.array(PathChangeSchema),
    closedPaths: z.array(PathChangeSchema),
    /** Listed head paths that are not new. */
    keptPathCount: z.number().int().min(0),
    silencedSteps: z.array(StepChangeSchema),
    restoredSteps: z.array(StepChangeSchema),
    addedEdges: z.array(z.string()),
    removedEdges: z.array(z.string()),
    requiredAccessChanged: z.array(z.object({ from: z.string(), to: z.string(), kind: z.string() }).strict()),
    /** The `kPathsPerJewel` the head was scanned with (the report only names listed paths). */
    kPathsPerJewel: z.number().int().min(1),
    counts: z
      .object({
        newEntryPoints: z.number().int().min(0),
        closedEntryPoints: z.number().int().min(0),
        newPaths: z.number().int().min(0),
        closedPaths: z.number().int().min(0),
        newlyReachableJewels: z.number().int().min(0),
        silencedSteps: z.number().int().min(0),
        restoredSteps: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();
export type ChangeReport = z.infer<typeof ChangeReportSchema>;
