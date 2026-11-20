/**
 * Provider-neutral resource representation shared by all loaders (plan JSON now;
 * HCL and CloudFormation in a later spec) and the AWS mapper/linker.
 * No Node-only APIs.
 */
import type { NormalizedResource, SourceRef } from '../graph/model';
import type { PolicyStatement } from './iam/types';

/** A value that cannot be resolved from the input. `refs` are resolved resource addresses (may be empty). */
export interface Unknown {
  unknown: true;
  ref: string;
  refs: string[];
}

/** A sensitive value removed by the loader. The value itself never enters the pipeline. */
export interface Redacted {
  redacted: true;
  /** Address the value came from by reference (for example `data.aws_secretsmanager_random_password.x`); never a value. */
  ref?: string;
}

export type RawValue = string | number | boolean | null | Unknown | Redacted | RawValue[] | { [key: string]: RawValue };

export interface RawResource {
  /** Terraform address, e.g. "aws_lambda_function.api". */
  address: string;
  /** e.g. "aws_lambda_function". */
  awsType: string;
  attributes: Record<string, RawValue>;
  /**
   * Resolved references per attribute path, e.g. { "role": ["aws_iam_role.fn"] }.
   * A path is the dot-joined keys with array indexes, e.g. "default_action.0.target_group_arn".
   */
  refs: Record<string, string[]>;
  source: SourceRef;
  /** Region from the provider configuration (constant only), used when the resource has no `region` value. */
  providerRegion?: string;
  /** The provider's `version_constraint` as written in the plan (read by the decoy generators only). */
  providerVersion?: string;
}

/** Output of the AWS mapper, input of the linker. */
export interface MappedResource {
  raw: RawResource;
  /** NormalizedResource without relationships (the linker adds them). */
  draft: NormalizedResource;
  /** Identity policy statements (inline/managed) attached to or defined by this resource. */
  statements: PolicyStatement[];
  /** Trust policy statements (roles). */
  trust: PolicyStatement[];
}

export interface ParserOptions {
  /** Address prefix: "<label>/<address>". */
  sourceLabel?: string;
  /** Account id used when synthesizing ARNs and the plan has several accounts. */
  accountId?: string;
  /** address -> real source location (a future HCL loader supplies this). */
  lineIndex?: Record<string, SourceRef>;
}

export function isUnknown(value: unknown): value is Unknown {
  return typeof value === 'object' && value !== null && (value as { unknown?: unknown }).unknown === true;
}

export function isRedacted(value: unknown): value is Redacted {
  return typeof value === 'object' && value !== null && (value as { redacted?: unknown }).redacted === true;
}

/**
 * Read an attribute by dot path ("metadata_options.0.http_tokens").
 * Returns undefined when absent. A sentinel (Unknown/Redacted) is returned as is
 * when the path ends on it, and the path cannot continue through it.
 */
export function valueAt(raw: RawResource, path: string): RawValue | undefined {
  let current: RawValue | undefined = raw.attributes;
  for (const segment of path.split('.')) {
    if (current === undefined || current === null) return undefined;
    if (isUnknown(current) || isRedacted(current)) return undefined;
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return undefined;
      current = current[Number(segment)];
    } else if (typeof current === 'object') {
      current = Object.prototype.hasOwnProperty.call(current, segment)
        ? (current as { [key: string]: RawValue })[segment]
        : undefined;
    } else {
      return undefined;
    }
  }
  return current;
}

/** Resolved reference addresses for an attribute path ([] when none). */
export function refsAt(raw: RawResource, path: string): string[] {
  return Object.prototype.hasOwnProperty.call(raw.refs, path) ? (raw.refs[path] ?? []) : [];
}

/** All references whose attribute path equals `prefix` or starts with `prefix.`; sorted, de-duplicated. */
export function refsUnder(raw: RawResource, prefix: string): string[] {
  const out = new Set<string>();
  for (const [path, addresses] of Object.entries(raw.refs)) {
    if (path === prefix || path.startsWith(`${prefix}.`)) for (const a of addresses) out.add(a);
  }
  return [...out].sort();
}
