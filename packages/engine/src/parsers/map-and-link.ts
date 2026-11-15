/**
 * The shared back half of every parser: RawResource[] -> NormalizedResource[].
 *
 * A loader (plan JSON now; HCL and CloudFormation in a later spec) only has to produce
 * RawResource[]; `mapAndLink` then maps AWS types and derives relationships. Nothing here knows
 * a file format.
 *
 * No Node-only APIs.
 */
import { compareStrings } from '../graph/ids';
import type { NormalizedResource } from '../graph/model';
import type { SourceError } from '../graph/resource';
import { linkResources } from './aws/linker';
import { mapResources, type SkippedSummary } from './aws/mapper';
import type { EdgeSources } from './aws/sources';
import type { RawResource } from './types';

export interface MapAndLinkOptions {
  /** Account id for synthesized ARNs when the input mentions several accounts. */
  accountId?: string;
  /** Source id used in Diagnostics (default "iac-parsers"). */
  sourceId?: string;
}

export interface MapAndLinkResult {
  /** One NormalizedResource per node, sorted by address, with relationships and `fromInternet` filled in. */
  resources: NormalizedResource[];
  /** Mapper and linker Diagnostics, sorted. */
  errors: SourceError[];
  /** Where each edge comes from (side map used by the remediation code; the graph does not change). */
  edgeSources: EdgeSources;
  /** Where recorded findings come from. */
  findingSources: EdgeSources;
  /** Resources that were not mapped: unsupported types (warned about) and context-only types (silent). */
  skipped: SkippedSummary;
}

/** Deterministic order for Diagnostics: file, line, severity, message. */
export function sortDiagnostics(errors: readonly SourceError[]): SourceError[] {
  return [...errors].sort(
    (a, b) =>
      compareStrings(a.file ?? '', b.file ?? '') ||
      (a.line ?? 0) - (b.line ?? 0) ||
      compareStrings(a.severity ?? 'error', b.severity ?? 'error') ||
      compareStrings(a.message, b.message),
  );
}

export function mapAndLink(raws: readonly RawResource[], options: MapAndLinkOptions = {}): MapAndLinkResult {
  const sourceId = options.sourceId ?? 'iac-parsers';
  const mapped = mapResources(raws, { sourceId });
  const linked = linkResources(mapped, { sourceId, ...(options.accountId === undefined ? {} : { accountId: options.accountId }) });
  return {
    resources: linked.resources,
    errors: sortDiagnostics([...mapped.errors, ...linked.errors]),
    skipped: mapped.skipped,
    edgeSources: linked.edgeSources,
    findingSources: linked.findingSources,
  };
}
