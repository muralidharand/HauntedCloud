/**
 * The in-memory context every remediation function works from: the raw resources, the edge sources the
 * linker recorded, the scan before any fix, the options to scan again with, and the `.tf` files.
 * Nothing here is serialized or stored; the web app keeps it only for the life of the page.
 *
 * No Node-only APIs.
 */
import { DEFAULT_K_PATHS_PER_JEWEL, type Edge, type Node, type RequiredAccess, type ScanOptions } from '../graph/model';
import type { AnalyzedScanResult } from '../analysis/types';
import { makeArnContext, type ArnContext } from '../parsers/aws/arn';
import { mapResources } from '../parsers/aws/mapper';
import type { EdgeSources } from '../parsers/aws/sources';
import type { MapAndLinkOptions } from '../parsers/map-and-link';
import type { RawResource } from '../parsers/types';
import { edgeKey } from '../graph/serialize';

export interface SourceFile {
  name: string;
  text: string;
}

export interface RemediationContext {
  raw: readonly RawResource[];
  resources: ReadonlyMap<string, RawResource>;
  edgeSources: EdgeSources;
  findingSources: EdgeSources;
  /** The scan before any fix (the same scan the user sees). */
  scan: AnalyzedScanResult;
  /** What a re-scan of a patched copy is given besides the resources. */
  scanInput: { crownJewelPins: string[]; requiredAccess: RequiredAccess[]; options: ScanOptions };
  /** The options `mapAndLink` ran with, so before and after are comparable. */
  mapOptions: MapAndLinkOptions;
  sourceFiles: readonly SourceFile[];
  arnContext: ArnContext;
  /** Graph lookups, built once. */
  nodeById: ReadonlyMap<string, Node>;
  edgeByKey: ReadonlyMap<string, Edge>;
}

export interface BuildContextInput {
  raw: readonly RawResource[];
  edgeSources: EdgeSources;
  findingSources: EdgeSources;
  mapOptions: MapAndLinkOptions;
  scan: AnalyzedScanResult;
  /** Options of the scan that produced `scan` (default: the engine defaults). */
  scanOptions?: ScanOptions;
  sourceFiles?: readonly SourceFile[];
}

export function buildRemediationContext(input: BuildContextInput): RemediationContext {
  const mapped = mapResources(input.raw, input.mapOptions.sourceId === undefined ? {} : { sourceId: input.mapOptions.sourceId });
  const arnContext = makeArnContext(
    [...mapped.nodes.map((n) => n.statements), ...mapped.nodes.map((n) => n.trust)],
    input.mapOptions.accountId === undefined ? {} : { accountId: input.mapOptions.accountId },
    input.mapOptions.sourceId ?? 'remediation',
  );
  return {
    raw: input.raw,
    resources: new Map(input.raw.map((r) => [r.address, r])),
    edgeSources: input.edgeSources,
    findingSources: input.findingSources,
    scan: input.scan,
    scanInput: {
      crownJewelPins: [...input.scan.crownJewelPins],
      requiredAccess: input.scan.requiredAccess.map((r) => ({ ...r })),
      options: input.scanOptions ?? { kPathsPerJewel: DEFAULT_K_PATHS_PER_JEWEL },
    },
    mapOptions: input.mapOptions,
    sourceFiles: input.sourceFiles ?? [],
    arnContext,
    nodeById: new Map(input.scan.graph.nodes.map((n) => [n.id, n])),
    edgeByKey: new Map(input.scan.graph.edges.map((e) => [edgeKey(e), e])),
  };
}

/** The Terraform address of a node id (`type:address` gives `address`; `internet` has none). */
export function addressOf(nodeId: string): string {
  const colon = nodeId.indexOf(':');
  return colon < 0 ? nodeId : nodeId.slice(colon + 1);
}

/** A copy of the context with other source files (the scan and sources are unchanged). */
export function withSourceFiles(ctx: RemediationContext, sourceFiles: readonly SourceFile[]): RemediationContext {
  return { ...ctx, sourceFiles };
}
