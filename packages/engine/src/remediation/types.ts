/**
 * Types and schemas of the remediation loop (values in .kiro/steering/remediation.md).
 * The schemas describe what the engine RETURNS (so a result can be checked after a JSON round trip);
 * inputs are plain TypeScript types.
 *
 * No Node-only APIs.
 */
import { z } from 'zod';
import type { RawResource, RawValue } from '../parsers/types';

// ---------------------------------------------------------------------------
// Patch ops: the only way a fix changes the model
// ---------------------------------------------------------------------------

const rawValue = z.custom<RawValue>((v) => v !== undefined, 'a RawValue');
const rawResource = z.custom<RawResource>((v) => typeof v === 'object' && v !== null, 'a RawResource');

export const OpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('set'), address: z.string(), path: z.string(), value: rawValue }).strict(),
  z.object({ op: z.literal('unset'), address: z.string(), path: z.string() }).strict(),
  z.object({ op: z.literal('add-item'), address: z.string(), path: z.string(), value: rawValue }).strict(),
  z.object({ op: z.literal('remove-item'), address: z.string(), path: z.string(), value: rawValue }).strict(),
  /** `pointer` is an RFC 6901 pointer into the JSON document held by the attribute `path` (a JSON string or an object). */
  z.object({ op: z.literal('json-set'), address: z.string(), path: z.string(), pointer: z.string(), value: rawValue }).strict(),
  /** Removes one exact entry from the `Action` list at `pointer` (`/Statement/<i>/Action`); never empties the list. */
  z.object({ op: z.literal('json-remove-item'), address: z.string(), path: z.string(), pointer: z.string(), value: z.string() }).strict(),
  /** Appends one statement to `/Statement`. Only a narrower `Allow` statement is accepted (see `apply.ts`). */
  z.object({ op: z.literal('json-add-statement'), address: z.string(), path: z.string(), statement: rawValue }).strict(),
  z.object({ op: z.literal('add-resource'), resource: rawResource }).strict(),
]);
export type Op = z.infer<typeof OpSchema>;

// ---------------------------------------------------------------------------
// Text plans: the same edit, described for the .tf renderer
// ---------------------------------------------------------------------------

export const HclExprSchema = z.union([z.object({ literal: z.string() }).strict(), z.object({ ref: z.string() }).strict()]);
export type HclExpr = z.infer<typeof HclExprSchema>;

/** A nested block written into an existing resource block: attributes (string, boolean or list of strings) and child blocks. */
export interface HclBlock {
  name: string;
  attributes: Array<{ name: string; value: string | boolean | string[] }>;
  children: HclBlock[];
}
export const HclBlockSchema: z.ZodType<HclBlock> = z.lazy(() =>
  z
    .object({
      name: z.string(),
      attributes: z.array(z.object({ name: z.string(), value: z.union([z.string(), z.boolean(), z.array(z.string())]) }).strict()),
      children: z.array(HclBlockSchema),
    })
    .strict(),
);

export const TextPlanSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('set-attribute'),
      address: z.string(),
      block: z.object({ name: z.string(), createIfMissing: z.boolean() }).strict().optional(),
      attribute: z.string(),
      from: z.string().optional(),
      to: HclExprSchema,
      /** Write the attribute line when the block does not have it (visibility fixes; a plan default is not in the file). */
      insertIfMissing: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('replace-list-entry'),
      address: z.string(),
      block: z.object({ name: z.string(), match: z.record(z.string(), z.union([z.string(), z.number()])) }).strict().optional(),
      attribute: z.string(),
      from: z.string(),
      to: z.array(HclExprSchema),
    })
    .strict(),
  z
    .object({
      kind: z.literal('policy-statement'),
      address: z.string(),
      attribute: z.enum(['policy', 'assume_role_policy']),
      statementIndex: z.number().int().min(0),
      expect: z.object({ actions: z.array(z.string()).optional(), conditionKey: z.string().optional() }).strict(),
      field: z.enum(['Resource', 'Action', 'ConditionValue']),
      conditionPath: z.array(z.string()).optional(),
      replace: z.array(z.object({ from: z.string(), to: z.array(HclExprSchema) }).strict()),
    })
    .strict(),
  z
    .object({
      kind: z.literal('policy-statement-split'),
      address: z.string(),
      attribute: z.literal('policy'),
      statementIndex: z.number().int().min(0),
      expect: z.object({ actions: z.array(z.string()) }).strict(),
      remove: z.string(),
      add: z.object({ effect: z.literal('Allow'), actions: z.array(z.string()), resources: z.array(HclExprSchema), conditionFromOriginal: z.boolean() }).strict(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('insert-block'),
      address: z.string(),
      block: HclBlockSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('append-block'),
      afterAddress: z.string(),
      resourceType: z.string(),
      /** `data` writes a `data "<type>" "<name>"` block (a decoy's random password source); default `resource`. */
      blockKind: z.enum(['resource', 'data']).optional(),
      name: z.string(),
      attributes: z.array(z.object({ name: z.string(), value: z.union([z.string(), z.boolean(), z.number(), z.object({ ref: z.string() }).strict()]) }).strict()),
      /** Nested blocks written inside the new resource (a trail's event selector). */
      blocks: z.array(HclBlockSchema).optional(),
    })
    .strict(),
]);
export type TextPlan = z.infer<typeof TextPlanSchema>;

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

export const PARAMETER_KIND_IDS = ['cidr', 'arn', 'role-arn', 'repo', 'branch', 'string-list', 's3-bucket-name', 'secret-name', 'email', 'account-id', 'region'] as const;
export const ParameterKindSchema = z.enum(PARAMETER_KIND_IDS);
export type ParameterKind = z.infer<typeof ParameterKindSchema>;

/** Kinds of the items of a `string-list` parameter. */
export const ItemKindSchema = z.enum(['arn', 'role-arn', 'action']);
export type ItemKind = z.infer<typeof ItemKindSchema>;

export const ParameterValueSchema = z.union([z.string(), z.array(z.string())]);
export type ParameterValue = z.infer<typeof ParameterValueSchema>;

/** What a generator declares. */
export interface ParameterDecl {
  name: string;
  label: string;
  description: string;
  /** `<UPPER_SNAKE>`; shown in diffs and snippets until a value exists. */
  placeholder: string;
  kind: ParameterKind;
  itemKind?: ItemKind;
  required: boolean;
  /** For `cidr`: the address family the replaced entry needs. */
  family?: 4 | 6;
}

export const ParameterSchema = z
  .object({
    name: z.string(),
    label: z.string(),
    description: z.string(),
    placeholder: z.string(),
    kind: ParameterKindSchema,
    itemKind: ItemKindSchema.optional(),
    required: z.boolean(),
    family: z.union([z.literal(4), z.literal(6)]).optional(),
    /** The value in use: typed by the user or prefilled from the suggestion. Absent while the parameter is missing. */
    value: ParameterValueSchema.optional(),
    /** True when `value` is the engine's suggestion and the user has not typed one: it must be confirmed. */
    suggested: z.boolean().optional(),
    /** Derived from the plan only. Prefilled when it is the single candidate. */
    suggestion: z.object({ value: ParameterValueSchema, note: z.string(), hclRef: z.string().optional() }).strict().optional(),
    /** Several candidates (none is prefilled). */
    choices: z.array(ParameterValueSchema).optional(),
    /** Why the value was rejected. */
    error: z.string().optional(),
  })
  .strict();
export type Parameter = z.infer<typeof ParameterSchema>;

// ---------------------------------------------------------------------------
// Proposals, residual steps, plans
// ---------------------------------------------------------------------------

export const MODE_REASONS = ['not-found', 'ambiguous', 'module', 'indexed', 'not-editable', 'no-value'] as const;
export const ModeReasonSchema = z.enum(MODE_REASONS);
export type ModeReason = z.infer<typeof ModeReasonSchema>;

/** Why a decoy proposal is rejected (decoys.md; first failing check wins). */
export const DECOY_REASONS = ['unlogged-trap', 'decoy-unwired', 'unverified-mapping', 'provider-too-old', 'name-collision', 'no-holder', 'trail-not-editable', 'already-covered'] as const;
export type DecoyReason = (typeof DECOY_REASONS)[number];
export const ProposalSchema = z
  .object({
    id: z.string(),
    generator: z.string(),
    /** Address of the resource the edit lands on. */
    target: z.string(),
    /** FC rule id, or `hardening`. */
    rule: z.string(),
    /** Step keys (`from>to>kind`) this proposal is meant to close. */
    closes: z.array(z.string()),
    summary: z.string(),
    ops: z.array(OpSchema),
    textPlan: z.array(TextPlanSchema),
    parameters: z.array(ParameterSchema),
    status: z.enum(['needs-parameters', 'ready', 'rejected']),
    /** Set only when `status` is `rejected` (decoys): why no patch is offered. */
    reason: z.enum(DECOY_REASONS).optional(),
    mode: z.enum(['diff', 'snippet']),
    modeReason: ModeReasonSchema.optional(),
    /** The unified diff of this proposal's edits (diff mode) or the labelled snippet (snippet mode). */
    text: z.string(),
  })
  .strict();
export type Proposal = z.infer<typeof ProposalSchema>;

export const MitigationSchema = z
  .object({
    kind: z.enum(['hardening', 'monitoring', 'decoy']),
    text: z.string(),
    /** A generator id, or the name of a planned feature (`detection-coverage`, `honeytoken`). */
    ref: z.string(),
    available: z.boolean(),
    proposalId: z.string().optional(),
  })
  .strict();
export type Mitigation = z.infer<typeof MitigationSchema>;

export const RESIDUAL_REASONS = ['guidance', 'not-editable', 'no-source', 'not-splittable', 'unsupported-finding'] as const;
export const ResidualStepSchema = z
  .object({
    /** `from>to>kind`, or `<node>|<finding>` for a finding with no generator. */
    key: z.string(),
    kinds: z.array(z.string()),
    rule: z.string(),
    fix: z.string(),
    reason: z.string(),
    why: z.enum(RESIDUAL_REASONS),
    mitigations: z.array(MitigationSchema),
  })
  .strict();
export type ResidualStep = z.infer<typeof ResidualStepSchema>;

export const ConflictSchema = z.object({ proposals: z.array(z.string()), target: z.string(), attribute: z.string(), message: z.string() }).strict();
export type Conflict = z.infer<typeof ConflictSchema>;

export type Selection =
  | { kind: 'choke'; key: string }
  | { kind: 'fixSet' }
  | { kind: 'finding'; node: string; finding: string }
  /** One silent step of the scan (`from|to`): hardening that makes it visible (detection-coverage.md). */
  | { kind: 'visibility'; key: string }
  /** One residual step or choke point (`from|to`) and the decoy kind placed on its route (decoys.md). Never part of a fix set. */
  | { kind: 'decoy'; key: string; decoyKind: string };

export const SelectionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('choke'), key: z.string() }).strict(),
  z.object({ kind: z.literal('fixSet') }).strict(),
  z.object({ kind: z.literal('finding'), node: z.string(), finding: z.string() }).strict(),
  z.object({ kind: z.literal('visibility'), key: z.string() }).strict(),
  z.object({ kind: z.literal('decoy'), key: z.string(), decoyKind: z.string() }).strict(),
]);

export const FixPlanSchema = z
  .object({
    selection: SelectionSchema,
    proposals: z.array(ProposalSchema),
    residual: z.array(ResidualStepSchema),
    conflicts: z.array(ConflictSchema),
    /** Hardening proposals offered as mitigations of residual steps (IMDSv2). They close no path: never validated or approved, not part of the fix patch. */
    hardening: z.array(ProposalSchema),
    /** FNV-1a over the sorted ops, parameter values, modes and rendered patch text. A validation carries the digest it ran on. */
    digest: z.string(),
  })
  .strict();
export type FixPlan = z.infer<typeof FixPlanSchema>;

/** Parameter values by proposal id and parameter name. */
export type ParameterValues = Readonly<Record<string, Readonly<Record<string, ParameterValue>>>>;

// ---------------------------------------------------------------------------
// Validation and approval
// ---------------------------------------------------------------------------

export const FLAGS = ['opens-path', 'breaks-required-access', 'unresolved-parameters', 'invalid-patch', 'no-visibility-gain', 'unlogged-trap', 'decoy-unwired', 'decoy-changes-real'] as const;
export const FlagSchema = z.enum(FLAGS);
export type Flag = z.infer<typeof FlagSchema>;
export const OVERRIDABLE_FLAGS: readonly Flag[] = ['opens-path', 'breaks-required-access'];

export const WARNINGS = ['adds-edge', 'no-subscriber'] as const;
export const WarningSchema = z.enum(WARNINGS);
export type Warning = z.infer<typeof WarningSchema>;
const StepNumber = z.number().int().min(1).nullable();
export const DecoyMetricSchema = z.object({ firstLoggedStep: StepNumber, firstAlertedStep: StepNumber }).strict();
export const DecoyPathReportSchema = z
  .object({
    /** `nodes.join('>')` of the listed path. The id is display only. */
    key: z.string(),
    id: z.string().optional(),
    decoyRoute: z.array(z.string()),
    /** `logged` of each step of the decoy route. */
    loggedRoute: z.array(z.boolean().nullable()),
    before: DecoyMetricSchema,
    after: DecoyMetricSchema,
    gain: z.object({ logged: z.enum(['new', 'earlier', 'same', 'later']), alerted: z.enum(['new', 'earlier', 'same', 'later']) }).strict(),
  })
  .strict();
export type DecoyPathReport = z.infer<typeof DecoyPathReportSchema>;
/** Validation of a decoy plan (decoys.md, "Validation"): what the decoy would see, and proof that nothing real changed. */
export const DecoyValidationSchema = z
  .object({
    kind: z.string(),
    holder: z.string(),
    touchStep: z.number().int().min(1).nullable(),
    detectedAtStep: StepNumber,
    alertWired: z.boolean().nullable(),
    paths: z.array(DecoyPathReportSchema),
    /** Real edges added, removed or with a lowered `logged`. Must be 0. */
    realEdgesChanged: z.number().int().min(0),
    /** Size of the symmetric difference of the real reachable sets and of the crown jewel sets. Must be 0. */
    realReachabilityChange: z.number().int().min(0),
  })
  .strict();
export type DecoyValidation = z.infer<typeof DecoyValidationSchema>;

/** Detection coverage of the listed paths before and after a plan (detection-coverage.md, Visibility fixes). */
export const ValidationDetectionSchema = z
  .object({
    silentStepsBefore: z.number().int(),
    silentStepsAfter: z.number().int(),
    listedPaths: z.array(
      z
        .object({ path: z.string(), stealthBefore: z.number(), stealthAfter: z.number(), silentBefore: z.number().int(), silentAfter: z.number().int() })
        .strict(),
    ),
  })
  .strict();
export type ValidationDetection = z.infer<typeof ValidationDetectionSchema>;

const BlastSummarySchema = z.object({ nodeCount: z.number(), crownJewelCount: z.number(), totalSensitivity: z.number() }).strict();
const BeforeAfter = <T extends z.ZodTypeAny>(item: T) => z.object({ before: item, after: item }).strict();

export const ValidationSchema = z
  .object({
    status: z.enum(['ok', 'flagged']),
    canApprove: z.boolean(),
    flags: z.array(FlagSchema),
    warnings: z.array(WarningSchema),
    /** `FixPlan.digest` of the plan this validation ran on. */
    planDigest: z.string(),
    /** Message of an `invalid-patch` or `unresolved-parameters` flag. */
    message: z.string().optional(),
    reachability: z
      .object({
        jewelsBefore: z.array(z.string()),
        jewelsAfter: z.array(z.string()),
        jewelsClosed: z.array(z.string()),
        newlyReachable: z.array(z.string()),
        reachableBefore: z.number(),
        reachableAfter: z.number(),
      })
      .strict(),
    edges: z.object({ removed: z.array(z.string()), added: z.array(z.string()) }).strict(),
    minCut: z.object({ before: z.number(), after: z.number(), removesRequiredAccessAfter: z.boolean() }).strict(),
    exposedSensitivity: BeforeAfter(z.number()),
    blastRadius: BeforeAfter(BlastSummarySchema),
    /** Display only: the scan's top-k paths as node sequences. Never decides a flag. */
    listedPaths: z.object({ before: z.array(z.string()), after: z.array(z.string()), removed: z.array(z.string()), added: z.array(z.string()) }).strict(),
    topRisk: BeforeAfter(z.number()),
    detection: ValidationDetectionSchema,
    requiredAccess: z.object({ intact: z.boolean(), broken: z.array(z.object({ from: z.string(), to: z.string(), kind: z.string() }).strict()) }).strict(),
    /** Only for a `decoy` plan. */
    decoy: DecoyValidationSchema.optional(),
  })
  .strict();
export type Validation = z.infer<typeof ValidationSchema>;

export const ValidationResultSchema = z
  .object({ combined: ValidationSchema, perProposal: z.record(z.string(), ValidationSchema).optional() })
  .strict();
export type ValidationResult = z.infer<typeof ValidationResultSchema>;

export const ApprovalSchema = z.union([
  z.object({ approved: z.literal(true), overridden: z.boolean(), overriddenFlags: z.array(FlagSchema) }).strict(),
  z.object({ approved: z.literal(false), reason: z.enum(['stale-validation', 'flagged']), flags: z.array(FlagSchema) }).strict(),
]);
export type Approval = z.infer<typeof ApprovalSchema>;
