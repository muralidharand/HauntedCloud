/**
 * Security graph model. Vocabulary follows .kiro/steering/graph-model.md exactly.
 * Zod schemas are the source of truth; TypeScript types are inferred from them.
 */
import { z } from 'zod';
import { ResourceFactsSchema } from '../detection/facts-types';

export const GRAPH_VERSION = 1 as const;

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

export const NODE_TYPES = [
  'internet',
  'entry',
  'compute',
  'identity',
  'policy',
  'data',
  'secret',
  'ai',
  'logging',
] as const;
export const NodeTypeSchema = z.enum(NODE_TYPES);
export type NodeType = z.infer<typeof NodeTypeSchema>;

export const EDGE_KINDS = [
  'network',
  'runs-as',
  'assume',
  'pass-role',
  'escalate',
  'read',
  'write',
  'invoke',
  'credential',
  'prompt',
] as const;
export const EdgeKindSchema = z.enum(EDGE_KINDS);
export type EdgeKind = z.infer<typeof EdgeKindSchema>;

// ---------------------------------------------------------------------------
// Node, Edge, Evidence
// ---------------------------------------------------------------------------

/** A number in 0..1 inclusive. Zod rejects NaN and Infinity. */
const unit = z.number().min(0).max(1);
/** Line numbers are integers >= 0. 0 means "unknown line". */
const line = z.number().int().min(0);

export const SourceRefSchema = z
  .object({
    file: z.string(),
    line,
  })
  .strict();
export type SourceRef = z.infer<typeof SourceRefSchema>;

export const EvidenceSchema = z
  .object({
    file: z.string(),
    line,
    statement: z.string(),
  })
  .strict();
export type Evidence = z.infer<typeof EvidenceSchema>;

export const NodeSchema = z
  .object({
    id: z.string().min(1),
    type: NodeTypeSchema,
    subtype: z.string(),
    name: z.string(),
    source: SourceRefSchema,
    tags: z.record(z.string(), z.string()),
    exposure: unit,
    /** Allowed on ALL node types. */
    sensitivity: unit,
    findings: z.array(z.string()),
    /**
     * A recognised decoy (lantern-traps, decoys.md): sensitivity 0, never a crown jewel or entry point, no outgoing
     * edge, excluded from paths, choke points, the fix set and reachability counts. Absent on every other node.
     */
    decoy: z.literal(true).optional(),
  })
  .strict();
export type Node = z.infer<typeof NodeSchema>;

/**
 * `certain`: the source proves the edge exists. `conditional`: it exists only if a
 * condition holds that the engine cannot evaluate (see graph-model.md).
 */
export const EDGE_CONFIDENCES = ['certain', 'conditional'] as const;
export const EdgeConfidenceSchema = z.enum(EDGE_CONFIDENCES);
export type EdgeConfidence = z.infer<typeof EdgeConfidenceSchema>;

export const EdgeSchema = z
  .object({
    from: z.string().min(1),
    to: z.string().min(1),
    kind: EdgeKindSchema,
    /** MITRE ATT&CK technique id, or "OWASP LLM01" for prompt edges. */
    technique: z.string(),
    /** Difficulty: > 0 and <= 10. Lower = easier for the attacker. */
    weight: z.number().gt(0).max(10),
    /** Defaults to `certain` so JSON written before this field existed still parses. */
    confidence: EdgeConfidenceSchema.default('certain'),
    evidence: EvidenceSchema,
    logged: z.boolean().nullable(),
  })
  .strict();
export type Edge = z.infer<typeof EdgeSchema>;

export const SecurityGraphSchema = z
  .object({
    version: z.literal(GRAPH_VERSION),
    nodes: z.array(NodeSchema),
    edges: z.array(EdgeSchema),
  })
  .strict();
export type SecurityGraph = z.infer<typeof SecurityGraphSchema>;

// ---------------------------------------------------------------------------
// Normalized resources (output of ResourceSource implementations)
// ---------------------------------------------------------------------------

/**
 * Weight as declared by a source. Range (> 0, <= 10) is validated by the
 * builder so that a bad value gives INVALID_WEIGHT naming the relationship.
 */
const declaredWeight = z.custom<number>((v) => typeof v === 'number', {
  message: 'weight must be a number',
});

export const NormalizedRelationshipSchema = z
  .object({
    /** Target resource ADDRESS (not a node id). */
    to: z.string().min(1),
    kind: EdgeKindSchema,
    technique: z.string().optional(),
    weight: declaredWeight.optional(),
    /** Default `certain`. */
    confidence: EdgeConfidenceSchema.optional(),
    evidence: EvidenceSchema,
    logged: z.boolean().nullable().optional(),
  })
  .strict();
export type NormalizedRelationship = z.input<typeof NormalizedRelationshipSchema>;

/** An edge from the virtual internet node to the declaring resource. */
export const InboundRelationshipSchema = NormalizedRelationshipSchema.omit({ to: true });
export type InboundRelationship = z.input<typeof InboundRelationshipSchema>;

export const NormalizedResourceSchema = z
  .object({
    /** Stable, unique across all sources, e.g. "aws_s3_bucket.logs" or "prod/aws_s3_bucket.logs". */
    address: z.string().min(1),
    type: NodeTypeSchema.exclude(['internet']),
    subtype: z.string(),
    name: z.string(),
    source: SourceRefSchema,
    tags: z.record(z.string(), z.string()).optional(),
    exposure: z.number().optional(),
    sensitivity: z.number().optional(),
    findings: z.array(z.string()).optional(),
    relationships: z.array(NormalizedRelationshipSchema).default([]),
    /** Inbound edges from the virtual internet node to THIS resource. */
    fromInternet: z.array(InboundRelationshipSchema).default([]),
    /** Logging, region and network facts for the detection analysis. The builder ignores it. */
    detection: ResourceFactsSchema.optional(),
    /** A recognised decoy (see `Node.decoy`). */
    decoy: z.literal(true).optional(),
  })
  .strict();
export type NormalizedResource = z.input<typeof NormalizedResourceSchema>;

// ---------------------------------------------------------------------------
// Scan input / result
// ---------------------------------------------------------------------------

export const RequiredAccessSchema = z
  .object({
    /** Node id or resource address. */
    from: z.string().min(1),
    /** Node id or resource address. */
    to: z.string().min(1),
    kind: EdgeKindSchema,
  })
  .strict();
export type RequiredAccess = z.infer<typeof RequiredAccessSchema>;

/** Default number of attack paths per crown jewel (.kiro/steering/graph-model.md). */
export const DEFAULT_K_PATHS_PER_JEWEL = 5;

export const ScanOptionsSchema = z
  .object({
    /** Attack paths kept per crown jewel (Yen's k-shortest). */
    kPathsPerJewel: z.number().int().positive().default(DEFAULT_K_PATHS_PER_JEWEL),
    /** Run the detection analysis (fills `Edge.logged`). Default true. */
    detection: z.boolean().optional(),
  })
  .passthrough();
export type ScanOptions = z.infer<typeof ScanOptionsSchema>;

export const ScanInputSchema = z
  .object({
    resources: z.array(NormalizedResourceSchema),
    /** Node ids or resource addresses of manually pinned crown jewels. */
    crownJewelPins: z.array(z.string().min(1)).default([]),
    requiredAccess: z.array(RequiredAccessSchema).default([]),
    options: ScanOptionsSchema.default({ kPathsPerJewel: DEFAULT_K_PATHS_PER_JEWEL }),
  })
  .strict();
export type ScanInput = z.input<typeof ScanInputSchema>;

export const BuildWarningSchema = z
  .object({
    code: z.enum(['MISSING_TARGET', 'DECOY_EDGE', 'DECOY_PIN', 'BLIND_DECOY']),
    /** Address of the declaring resource. */
    address: z.string(),
    message: z.string(),
  })
  .strict();
export type BuildWarning = z.infer<typeof BuildWarningSchema>;

export const ScanMetaSchema = z
  .object({
    graphVersion: z.literal(GRAPH_VERSION),
    nodeCount: z.number().int().nonnegative(),
    edgeCount: z.number().int().nonnegative(),
    warnings: z.array(BuildWarningSchema),
  })
  .strict();
export type ScanMeta = z.infer<typeof ScanMetaSchema>;

export const ScanResultSchema = z
  .object({
    graph: SecurityGraphSchema,
    /** Resolved node ids, sorted and de-duplicated. */
    crownJewelPins: z.array(z.string()),
    requiredAccess: z.array(RequiredAccessSchema),
    meta: ScanMetaSchema,
  })
  // Later specs add optional analysis fields.
  .passthrough();
export type ScanResult = z.infer<typeof ScanResultSchema>;
