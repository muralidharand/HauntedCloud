/**
 * Pluggable resource sources.
 *
 * Contract: resource ADDRESSES MUST be unique across all sources used in one
 * scan. A source prefixes its addresses with a stack or source label when
 * collisions are possible, e.g. "prod/aws_s3_bucket.logs".
 *
 * Sources receive strings or parsed objects, never file paths: file reading
 * happens in the CLI or web layer. A future "aws-live" source must be read-only
 * (SecurityAudit / ViewOnlyAccess); see safety.md.
 */
import type { NormalizedResource } from './model';

export interface SourceError {
  /** Source id that reported the problem. */
  source: string;
  message: string;
  /**
   * `error` (default): malformed input or an unreadable document.
   * `warning`: unresolved references, unsupported types, skipped features.
   * `info`: a note that changes nothing (for example a recognised decoy).
   */
  severity?: 'error' | 'warning' | 'info';
  /** Optional stable code for a diagnostic (for example `decoy-recognised`). */
  code?: string;
  file?: string;
  line?: number;
}

export interface ResourceSourceResult {
  resources: NormalizedResource[];
  errors: SourceError[];
}

export interface ResourceSource<TInput = unknown> {
  readonly id:
    | 'terraform-plan'
    | 'terraform-hcl'
    | 'cloudformation'
    | 'iam-json'
    | 'aws-live'
    | 'in-memory'
    | (string & {});
  load(input: TInput): ResourceSourceResult | Promise<ResourceSourceResult>;
}

/** A merged result also remembers which source produced each resource (for collision messages). */
export interface NamedSourceResult extends ResourceSourceResult {
  /** Source id; defaults to "source-<index>" when omitted. */
  sourceId?: string;
}

/**
 * Concatenate resources and errors from several sources in input order.
 * Never drops a resource: collisions are reported as SourceErrors (one per
 * colliding duplicate) and the builder then rejects them with DUPLICATE_ADDRESS.
 */
export function mergeSources(results: readonly NamedSourceResult[]): ResourceSourceResult {
  const resources: NormalizedResource[] = [];
  const errors: SourceError[] = [];
  const firstSeenIn = new Map<string, string>();

  results.forEach((result, index) => {
    const sourceId = result.sourceId ?? `source-${index}`;
    errors.push(...result.errors);
    for (const resource of result.resources) {
      const previous = firstSeenIn.get(resource.address);
      if (previous !== undefined) {
        errors.push({
          source: sourceId,
          message: `Address collision: "${resource.address}" is defined by both "${previous}" and "${sourceId}". Prefix addresses with a stack or source label.`,
          file: resource.source.file,
          line: resource.source.line,
        });
      } else {
        firstSeenIn.set(resource.address, sourceId);
      }
      resources.push(resource);
    }
  });

  return { resources, errors };
}

/** Trivial in-memory source used by tests and the example graph. */
export function inMemorySource(resources: readonly NormalizedResource[]): ResourceSource<void> {
  return {
    id: 'in-memory',
    load: () => ({ resources: [...resources], errors: [] }),
  };
}
