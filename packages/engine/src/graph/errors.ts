export type GraphBuildErrorCode =
  | 'RESERVED_ADDRESS'
  | 'DUPLICATE_ADDRESS'
  | 'MISSING_TARGET'
  | 'INVALID_WEIGHT'
  | 'INVALID_RESOURCE'
  | 'UNKNOWN_PIN'
  | 'UNKNOWN_REQUIRED_ACCESS';

export class GraphBuildError extends Error {
  readonly code: GraphBuildErrorCode;
  constructor(code: GraphBuildErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'GraphBuildError';
    this.code = code;
  }
}

export type GraphParseErrorCode =
  | 'INVALID_JSON'
  | 'SCHEMA'
  | 'UNSUPPORTED_VERSION'
  | 'DANGLING_EDGE'
  | 'DUPLICATE_NODE';

export class GraphParseError extends Error {
  readonly code: GraphParseErrorCode;
  constructor(code: GraphParseErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'GraphParseError';
    this.code = code;
  }
}
