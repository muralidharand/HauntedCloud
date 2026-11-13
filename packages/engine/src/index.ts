// Public API of @hauntedcloud/engine. Apps import only from here.

export * from './graph/model';
export { DEFAULT_EDGE_WEIGHTS, defaultWeight, runsAsWeight, type ImdsMode } from './graph/weights';
export { DEFAULT_TECHNIQUES } from './graph/techniques';
export { INTERNET_ID, nodeId, compareStrings, looksLikeNodeId } from './graph/ids';
export {
  GraphBuildError,
  GraphParseError,
  type GraphBuildErrorCode,
  type GraphParseErrorCode,
} from './graph/errors';
export * from './graph/edges';
export {
  mergeSources,
  inMemorySource,
  type ResourceSource,
  type ResourceSourceResult,
  type NamedSourceResult,
  type SourceError,
} from './graph/resource';
export { GraphBuilder, buildGraph, type BuildOptions, type BuildResult } from './graph/builder';
export {
  serializeGraph,
  deserializeGraph,
  toGraphology,
  fromGraphology,
  canonicalize,
  edgeKey,
  type GraphologyGraph,
} from './graph/serialize';
export { exampleResources, buildExampleGraph } from './graph/example';
export { scan } from './scan';
// IaC parsers
export { parsePolicyDocument, serializePolicy, type ParsePolicyResult } from './parsers/iam/policy';
export { allows, type AllowsResult } from './parsers/iam/evaluate';
export type { PolicyStatement, PolicyEffect, PolicyPrincipal, PolicyCondition } from './parsers/iam/types';
export { terraformPlanSource, loadPlanResources, type PlanFile, type PlanInput, type PlanSourceInput, type PlanSourceResult } from './parsers/terraform-plan';
export { mapAndLink, type MapAndLinkOptions, type MapAndLinkResult } from './parsers/map-and-link';
export { MAX_FILE_BYTES } from './parsers/limits';
export { listEntryPoints, listCrownJewels, hopDistances } from './analysis/basics';
export type { SkippedSummary } from './parsers/aws/mapper';
export type { RawResource, RawValue, Unknown, Redacted, ParserOptions } from './parsers/types';
export { DEFAULT_SENSITIVITY, CROWN_JEWEL_THRESHOLD, SENSITIVE_TAG_WORDS, PROD_SENSITIVITY, PROD_TAG_TOKENS, defaultSensitivity, hasSensitiveTag, hasProdTag } from './graph/sensitivity';
// Attack-path analysis: types and scoring constants
export {
  EdgeDetailSchema, EntryPointSchema, CrownJewelSchema, PathStepSchema, RiskSchema, AttackPathSchema,
  AnalysisResultSchema, AnalyzedScanResultSchema,
  type EdgeDetail, type EntryPoint, type CrownJewel, type PathStep, type Risk, type AttackPath,
  type AnalysisResult, type AnalyzedScanResult,
} from './analysis/types';
export {
  CONDITIONAL_PENALTY, CONDITIONAL_FACTOR, VULN_RAISE, ADMIN_PORT_RAISE, ALL_PORTS_RAISE, MAX_STEP_WEIGHT,
} from './scoring/constants';
