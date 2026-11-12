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
