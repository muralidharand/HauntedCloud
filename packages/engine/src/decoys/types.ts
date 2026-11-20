/**
 * Result types of the decoy analysis (.kiro/steering/decoys.md, "Graph and scan representation").
 * No Node-only APIs.
 */
import { z } from 'zod';
/** Decoy kinds known to the analysis (generator ids of `decoys.md`). */
export const DecoyKindSchema = z.enum(['decoy-secret']);
export type DecoyKind = z.infer<typeof DecoyKindSchema>;
/** One decoy node present in the plan: where an attacker meets it and what would be seen. */
export const DecoyResultSchema = z
  .object({
    node: z.string(),
    kind: DecoyKindSchema,
    /** The identity that can read the decoy on the route (null when no identity reads it). */
    holder: z.string().nullable(),
    /** `nodes[0..holderIndex] + [decoy]` of the best listed path through the holder; empty when no listed path has one. */
    route: z.array(z.string()),
    /** `logged` of each step of the route (length = route.length - 1, or empty). */
    logged: z.array(z.boolean().nullable()),
    /** 1-based position of the touch step when it is `logged === true`, else null. */
    detectedAtStep: z.number().int().min(1).nullable(),
    /** True when the alert route is wired, false when not, null when the plan leaves it unknown. */
    alertWired: z.boolean().nullable(),
    /** 1-based index of the first alerted step of the route, or null. */
    firstAlertedStep: z.number().int().min(1).nullable(),
  })
  .strict();
export type DecoyResult = z.infer<typeof DecoyResultSchema>;
