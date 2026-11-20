/**
 * Result types of the attack-path analysis (entry points, crown jewels, attack paths, risk).
 * Shapes are defined in .kiro/specs/attack-paths/design.md; values and formulas in
 * .kiro/steering/risk-scoring.md. No Node-only APIs.
 */
import { z } from 'zod';
import { EdgeConfidenceSchema, EdgeKindSchema, EvidenceSchema, ScanResultSchema } from '../graph/model';
import { DetectionResultSchema } from '../detection/types';
import { DecoyResultSchema } from '../decoys/types';
import { ChokePointsSchema, MinimalFixSetSchema } from './fix-types';

/** One edge as listed inside a step or an entry point (stored weight, never the ranking weight). */
export const EdgeDetailSchema = z
  .object({
    kind: EdgeKindSchema,
    technique: z.string(),
    weight: z.number(),
    confidence: EdgeConfidenceSchema,
    evidence: EvidenceSchema,
    logged: z.boolean().nullable(),
  })
  .strict();
export type EdgeDetail = z.infer<typeof EdgeDetailSchema>;

export const EntryPointSchema = z
  .object({
    node: z.string(),
    /** Kind of the primary `internet` edge (parallel edges collapse, see risk-scoring.md). */
    edgeKind: EdgeKindSchema,
    /** Every `internet -> node` edge, primary first. */
    edges: z.array(EdgeDetailSchema).min(1),
    confidence: EdgeConfidenceSchema,
    /** Unique, sorted. */
    techniques: z.array(z.string()),
  })
  .strict();
export type EntryPoint = z.infer<typeof EntryPointSchema>;

export const CrownJewelSchema = z
  .object({
    node: z.string(),
    reason: z.enum(['sensitivity', 'pin', 'both']),
    sensitivity: z.number(),
  })
  .strict();
export type CrownJewel = z.infer<typeof CrownJewelSchema>;

export const PathStepSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    /** Kind of the primary edge. */
    kind: EdgeKindSchema,
    /** MITRE ATT&CK id (or `OWASP LLM01`) of the primary edge. */
    technique: z.string(),
    /** Stored weight of the primary edge. */
    weight: z.number(),
    /** `certain` if any collapsed edge is `certain`. */
    confidence: EdgeConfidenceSchema,
    /** Evidence of the primary edge. */
    evidence: EvidenceSchema,
    logged: z.boolean().nullable(),
    /** All collapsed edges of this node pair, primary first. */
    edges: z.array(EdgeDetailSchema).min(1),
  })
  .strict();
export type PathStep = z.infer<typeof PathStepSchema>;

export const RiskSchema = z
  .object({
    exposure: z.number().min(0).max(1),
    exploitability: z.number().min(0).max(1),
    impact: z.number().min(0).max(1),
    /** round(100 x exposure x exploitability x impact). */
    score: z.number().int().min(0).max(100),
  })
  .strict();
export type Risk = z.infer<typeof RiskSchema>;

export const AttackPathSchema = z
  .object({
    id: z.string().regex(/^P[1-9][0-9]*$/),
    jewel: z.string(),
    entryPoint: z.string(),
    /** Starts at `internet`, ends at `jewel`, no repeated node. */
    nodes: z.array(z.string()).min(2),
    /** Primary kinds, length nodes - 1 (this is what expected.json records). */
    edgeKinds: z.array(EdgeKindSchema),
    steps: z.array(PathStepSchema).min(1),
    /** Sum of stored weights of the primary edges. */
    totalWeight: z.number(),
    /** Sum of effective weights (conditional edges +1); used only for ordering. */
    rankWeight: z.number(),
    confidence: EdgeConfidenceSchema,
    risk: RiskSchema,
  })
  .strict();
export type AttackPath = z.infer<typeof AttackPathSchema>;

export const AnalysisResultSchema = z
  .object({
    entryPoints: z.array(EntryPointSchema).default([]),
    crownJewels: z.array(CrownJewelSchema).default([]),
    attackPaths: z.array(AttackPathSchema).default([]),
    /** Edge choke points that pass the listing rule, the top nodes, and the paths they are ranked over. */
    chokePoints: ChokePointsSchema.default({ edges: [], nodes: [], totalPaths: 0 }),
    /** Cheapest set of steps that leaves no route from the internet to any crown jewel. */
    minimalFixSet: MinimalFixSetSchema.default({ steps: [], cost: 0, flow: 0, removesRequiredAccess: false }),
    /** Per-edge and per-path detection coverage (empty when the analysis is off). */
    detection: DetectionResultSchema.default({ edges: [], paths: [] }),
    /** One entry per decoy node of the plan (lantern-traps); empty without decoys or when detection is off. */
    decoys: z.array(DecoyResultSchema).default([]),
  })
  .strict();
export type AnalysisResult = z.infer<typeof AnalysisResultSchema>;
/** What `analyzeAttackPaths` returns: the attack path part of the analysis (choke points are added by `scan()`). */
export type AttackPathAnalysis = Pick<AnalysisResult, 'entryPoints' | 'crownJewels' | 'attackPaths'>;

/**
 * `scan()` result: the graph result of the security-graph spec plus the analysis fields.
 * Extends `ScanResultSchema` here (not in model.ts) so model.ts does not import analysis code.
 */
export const AnalyzedScanResultSchema = ScanResultSchema.extend(AnalysisResultSchema.shape);
export type AnalyzedScanResult = z.infer<typeof AnalyzedScanResultSchema>;
