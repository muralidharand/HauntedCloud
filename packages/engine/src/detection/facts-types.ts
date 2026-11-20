/**
 * Logging, region and network facts recorded by the mapper on `NormalizedResource.detection`
 * (.kiro/steering/detection-coverage.md, "Reading the plan"). Zod only: no import of graph or
 * analysis code, so `graph/model.ts` can use it. A fact that is not stated is absent, never defaulted.
 * No Node-only APIs.
 */
import { z } from 'zod';

/** `'unknown'` = an Unknown sentinel or an attribute the mapper could not read. */
export const TriSchema = z.union([z.boolean(), z.literal('unknown')]);
export type Tri = z.infer<typeof TriSchema>;

export const ReadWriteSchema = z.enum(['All', 'ReadOnly', 'WriteOnly', 'unknown']);
export type ReadWrite = z.infer<typeof ReadWriteSchema>;

/** One classic `data_resource` or one advanced data selector. */
export const DataSelectorSchema = z
  .object({
    type: z.enum(['S3', 'Lambda', 'DynamoDB', 'BedrockAgentAlias']),
    /** `all` or ARN prefixes (for example `arn:aws:s3:::bucket/`). */
    scope: z.union([z.literal('all'), z.literal('unknown'), z.object({ prefixes: z.array(z.string()) }).strict()]),
    readWrite: ReadWriteSchema,
    /** False when an advanced selector uses a field the engine does not model. */
    evaluable: z.boolean(),
  })
  .strict();
export type DataSelector = z.infer<typeof DataSelectorSchema>;

export const CloudTrailFactsSchema = z
  .object({
    kind: z.literal('cloudtrail'),
    enabled: TriSchema,
    multiRegion: TriSchema,
    organization: TriSchema,
    /** `include_global_service_events` (provider default true). */
    globalServiceEvents: TriSchema,
    homeRegion: z.string().optional(),
    management: z
      .object({ included: TriSchema, readWrite: ReadWriteSchema, evaluable: z.boolean() })
      .strict(),
    dataSelectors: z.union([z.array(DataSelectorSchema), z.literal('unknown')]),
  })
  .strict();

export type CloudTrailFacts = z.infer<typeof CloudTrailFactsSchema>;

export const FlowLogFactsSchema = z
  .object({
    kind: z.literal('flow-log'),
    /** Addresses of the `aws_vpc` or `aws_subnet` the flow log is attached to. */
    scope: z.union([
      z.object({ vpc: z.string() }).strict(),
      z.object({ subnet: z.string() }).strict(),
      z.literal('interface'),
      z.literal('unknown'),
    ]),
    traffic: z.enum(['ACCEPT', 'REJECT', 'ALL', 'unknown']),
  })
  .strict();

export type FlowLogFacts = z.infer<typeof FlowLogFactsSchema>;

export const GuardDutyFactsSchema = z.object({ kind: z.literal('guardduty'), enabled: TriSchema }).strict();
export type GuardDutyFacts = z.infer<typeof GuardDutyFactsSchema>;

export const BedrockInvocationFactsSchema = z
  .object({ kind: z.literal('bedrock-invocation'), enabled: TriSchema })
  .strict();

/** Folded onto the REST API node: one entry per `aws_api_gateway_stage` of the API. */
export const ApiStagesFactsSchema = z
  .object({ kind: z.literal('api-stages'), stages: z.array(z.object({ accessLog: TriSchema }).strict()) })
  .strict();

export type ApiStagesFacts = z.infer<typeof ApiStagesFactsSchema>;

/** A parsed EventBridge `event_pattern` (a JSON object; values are kept as written). */
export const EventPatternSchema = z.record(z.string(), z.unknown());
export type EventPattern = z.infer<typeof EventPatternSchema>;

const TagsSchema = z.record(z.string(), z.string());

/**
 * Alert route facts (`lantern-traps`, `decoys.md`, "Alert wiring"). Facts only: the five resource types are
 * `logging` nodes of subtype `alert-route` with no edges. Targets fold onto their rule and subscriptions onto
 * their topic. A topic reference is the plan address of the topic, a literal ARN as written, or `'unknown'`.
 */
export const EventRuleFactsSchema = z
  .object({
    kind: z.literal('event-rule'),
    /** The literal `name` of the rule when stated (a topic policy names the rule by it). */
    name: z.string().optional(),
    state: z.enum(['ENABLED', 'ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS', 'DISABLED', 'unknown']),
    pattern: z.union([EventPatternSchema, z.literal('unknown')]),
    bus: z.enum(['default', 'other']),
    tags: TagsSchema,
    targets: z.array(z.object({ topic: z.string() }).strict()),
  })
  .strict();
export type EventRuleFacts = z.infer<typeof EventRuleFactsSchema>;

export const SnsTopicFactsSchema = z
  .object({
    kind: z.literal('sns-topic'),
    tags: TagsSchema,
    subscribers: z.union([z.number().int().nonnegative(), z.literal('unknown')]),
  })
  .strict();
export type SnsTopicFacts = z.infer<typeof SnsTopicFactsSchema>;

export const SnsTopicPolicyFactsSchema = z
  .object({
    kind: z.literal('sns-topic-policy'),
    topic: z.string(),
    /** Literal source ARNs the policy lets the events service publish from; `*` for an unconditional allow. */
    allowsEventsFrom: z.union([z.array(z.string()), z.literal('unknown')]),
  })
  .strict();
export type SnsTopicPolicyFacts = z.infer<typeof SnsTopicPolicyFactsSchema>;

export const AlertRouteFactsSchema = z.discriminatedUnion('kind', [EventRuleFactsSchema, SnsTopicFactsSchema, SnsTopicPolicyFactsSchema]);
export type AlertRouteFacts = z.infer<typeof AlertRouteFactsSchema>;

export const LoggingFactsSchema = z.discriminatedUnion('kind', [
  CloudTrailFactsSchema,
  FlowLogFactsSchema,
  GuardDutyFactsSchema,
  BedrockInvocationFactsSchema,
  ApiStagesFactsSchema,
  EventRuleFactsSchema,
  SnsTopicFactsSchema,
  SnsTopicPolicyFactsSchema,
]);
export type LoggingFacts = z.infer<typeof LoggingFactsSchema>;

export const ResourceFactsSchema = z
  .object({
    /** Stated region only (own `region` or the provider constant); never the `us-east-1` fallback. */
    region: z.string().optional(),
    /** Bucket name, function name or table name, when stated (used to match data event selectors). */
    resourceName: z.string().optional(),
    /** Addresses of the `aws_vpc` and `aws_subnet` of a compute, load balancer or database node. */
    network: z.union([z.object({ vpc: z.string().optional(), subnets: z.array(z.string()) }).strict(), z.literal('unknown')]).optional(),
    logging: LoggingFactsSchema.optional(),
  })
  .strict();
export type ResourceFacts = z.infer<typeof ResourceFactsSchema>;
