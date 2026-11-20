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
export { listEntryPoints, listCrownJewels, hopDistances, bfsFrom, type Reach } from './analysis/basics';
export type { SkippedSummary } from './parsers/aws/mapper';
export type { RawResource, RawValue, Unknown, Redacted, ParserOptions } from './parsers/types';
export { DEFAULT_SENSITIVITY, CROWN_JEWEL_THRESHOLD, SENSITIVE_TAG_WORDS, PROD_SENSITIVITY, PROD_TAG_TOKENS, defaultSensitivity, hasSensitiveTag, hasProdTag } from './graph/sensitivity';
// Attack-path analysis: types and scoring constants
export {
  EdgeDetailSchema, EntryPointSchema, CrownJewelSchema, PathStepSchema, RiskSchema, AttackPathSchema,
  AnalysisResultSchema, AnalyzedScanResultSchema,
  type EdgeDetail, type EntryPoint, type CrownJewel, type PathStep, type Risk, type AttackPath,
  type AnalysisResult, type AnalyzedScanResult, type AttackPathAnalysis,
} from './analysis/types';
export {
  CONDITIONAL_PENALTY, CONDITIONAL_FACTOR, VULN_RAISE, ADMIN_PORT_RAISE, ALL_PORTS_RAISE, MAX_STEP_WEIGHT,
} from './scoring/constants';
export { analyzeAttackPaths, type AttackPathOptions } from './analysis/attack-paths';
export { describeEntryPoints, describeCrownJewels } from './analysis/entry-points';
export { isVulnerabilityFinding, scorePath } from './scoring/risk';
// Blast radius, choke points and the minimal fix set (blast-radius spec)
export { blastRadius, leakSimulation, isLeakSubject, type BlastRadiusOptions } from './analysis/blast-radius';
export { chokePoints, annotateFixSet, closesLabel, type ChokePointOptions } from './analysis/choke-points';
export { minimalFixSet, type MinimalFixSetOptions } from './analysis/min-cut';
export {
  BlastNodeSchema, BlastRadiusSchema, LeakSimulationSchema, FixChoiceSchema, ChokeStepSchema, ChokeNodeSchema,
  ChokePointsSchema, MinimalFixSetSchema, stepKey,
  type BlastNode, type BlastRadius, type LeakSimulation, type FixChoice, type ChokeStep, type ChokeNode,
  type ChokePoints, type MinimalFixSet,
} from './analysis/fix-types';
export {
  FIX_RULES, estimateFixCost, stepFixCost, makeFixCostContext,
  type FixRule, type FixEstimate, type FixCostContext, type FixCostLevel,
} from './analysis/fix-cost';

// Remediation loop (remediation-loop spec)
export * from './remediation';
export { collapseEdges, edgeDetail, stepLogged, type CollapsedStep, type CollapsedGraph } from './analysis/collapse';
export * from './detection/types';
export * from './decoys';
export { analyzeDetection, pathDetection, MAPPING_ROWS, ALERT_ROWS, type DetectionAnalysis, type MappingRow, type AlertRow, type Proves } from './detection';
export { IAM_ADMIN_EQUIVALENT } from './graph/findings';

// cli-and-pr-bot: plan text to scan
export { loadPlanScan, type Diagnostic, type LoadPlanInput, type LoadPlanResult } from './diff/load';
export { pathSeverity, severityRank, type Severity } from './diff/severity';
export { stepKey as pathStepKey, edgeSet, missingSteps, isNewPath, isClosedPath } from './diff/steps';
export { ChangeReportSchema, PathChangeSchema, StepChangeSchema, type ChangeReport, type PathChange, type StepChange } from './diff/types';
export { diffScans, type DiffOptions } from './diff/diff';
export { FAIL_ON_VALUES, shouldFail, countedPaths, type FailOn, type FailInput } from './diff/fail';
export { filterByMinRisk, hiddenText } from './report/min-risk';
export { PLAIN_VOCABULARY, countWord, type Vocabulary } from './report/vocabulary';
export { summaryLine, NO_CHANGE_TEXT } from './report/summary';
export { detectionText } from './report/detection-text';
export { COMMENT_MARKER, COMMENT_MAX_CHARS, MERMAID_MAX_PATHS, MERMAID_MAX_NODES } from './report/comment';
export { renderMermaid, mermaidLabel, MERMAID_LABEL_MAX, type MermaidResult } from './report/mermaid';
export { renderComment, escapeMarkdown, type CommentOptions, type FixSection } from './report/markdown';
export {
  renderSarif, withSourceEvidence, sarifItemFromPath, sarifItemFromChange, sarifUri, fingerprint, SARIF_RULE_ID, SARIF_FINGERPRINT_KEY,
  type SarifItem, type SarifOptions,
} from './report/sarif';
export { nodeLabel, pathLabels } from './report/labels';
