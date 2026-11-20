/**
 * The decoy suggestion (.kiro/steering/decoys.md, "Placement"): what `proposeDecoys` returns for one residual step.
 * Strict zod schemas of what the engine RETURNS. No Node-only APIs.
 */
import { z } from 'zod';
import { DECOY_REASONS, DecoyPathReportSchema, FixPlanSchema } from '../remediation/types';
import { DecoyKindSchema } from './types';
const Step = z.number().int().min(1).nullable();
export const DecoyStatusSchema = z.enum(['ready', 'needs-parameters', 'rejected']);
export type DecoyStatus = z.infer<typeof DecoyStatusSchema>;
export const DecoySuggestionSchema = z
  .object({
    /** `from|to` of the residual step. */
    step: z.string(),
    kind: DecoyKindSchema,
    holder: z.string().nullable(),
    name: z.string().nullable(),
    decoyNode: z.string().nullable(),
    status: DecoyStatusSchema,
    reason: z.enum(DECOY_REASONS).optional(),
    text: z.string(),
    /** 1-based position of the decoy step on the top path's route, or null without a route. */
    touchStep: z.number().int().min(1).nullable(),
    /** Equals `touchStep` when the touch step is recorded, else null. */
    detectedAtStep: Step,
    alertWired: z.boolean().nullable(),
    logging: z.object({ trail: z.string().nullable(), selector: z.enum(['minimal-trail', 'none']) }).strict(),
    /** One entry per listed path that contains the holder, the top path first. Empty without a holder. */
    paths: z.array(DecoyPathReportSchema),
    plan: FixPlanSchema,
  })
  .strict();
export type DecoySuggestion = z.infer<typeof DecoySuggestionSchema>;
