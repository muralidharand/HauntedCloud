/**
 * Edge sources: where in the Terraform model each graph edge comes from (remediation-loop spec).
 *
 * The linker records, next to every relationship it creates, the resource attribute (and policy
 * statement) that creates it. This is a side map: the graph schema (`NormalizedResource`, `Node`,
 * `Edge`) does not change, and nothing in the scan reads it. The remediation code uses it to know
 * which attribute a fix must edit, and refuses to guess when a source is missing.
 *
 * No Node-only APIs.
 */
import { compareStrings } from '../../graph/ids';

export interface EdgeSource {
  /** The resource that holds the attribute (the policy resource, not the role it is attached to). */
  address: string;
  /** Dotted attribute path: `authorization_type`, `ingress.2`, `policy`, `assume_role_policy`, `acl`, ... */
  attributePath: string;
  /** Position in the policy document's `Statement` array. */
  statementIndex?: number;
  /**
   * Extra detail: `<operator>:<key>` of the trust condition, `cidr:<value>` of a world-open entry, or
   * `unsourced:<text>` for a contributor that cannot be edited (for example an AWS managed policy).
   */
  detail?: string;
}

export type EdgeSources = ReadonlyMap<string, readonly EdgeSource[]>;

/** Key of an edge: addresses, not node ids. `internet` is the from address of inbound exposure. */
export const edgeSourceKey = (from: string, kind: string, to: string): string => `${from}|${kind}|${to}`;
/** Key of a finding on a resource. */
export const findingSourceKey = (address: string, finding: string): string => `${address}|${finding}`;

export const UNSOURCED_PREFIX = 'unsourced:';

export const isUnsourced = (source: EdgeSource): boolean => source.detail?.startsWith(UNSOURCED_PREFIX) === true;

const sourceKey = (s: EdgeSource): string =>
  `${s.address}\u0000${s.attributePath}\u0000${String(s.statementIndex ?? -1).padStart(8, '0')}\u0000${s.detail ?? ''}`;

export function compareSources(a: EdgeSource, b: EdgeSource): number {
  return compareStrings(sourceKey(a), sourceKey(b));
}

/** Collects sources while the linker runs; duplicates merge, output is sorted. */
export class SourceRecorder {
  private readonly map = new Map<string, Map<string, EdgeSource>>();

  record(key: string, sources: Iterable<EdgeSource>): void {
    let entry = this.map.get(key);
    for (const source of sources) {
      if (entry === undefined) {
        entry = new Map();
        this.map.set(key, entry);
      }
      entry.set(sourceKey(source), source);
    }
  }

  edge(from: string, kind: string, to: string, sources: Iterable<EdgeSource>): void {
    this.record(edgeSourceKey(from, kind, to), sources);
  }

  finding(address: string, finding: string, sources: Iterable<EdgeSource>): void {
    this.record(findingSourceKey(address, finding), sources);
  }

  build(): EdgeSources {
    const out = new Map<string, readonly EdgeSource[]>();
    for (const key of [...this.map.keys()].sort(compareStrings)) {
      out.set(key, [...(this.map.get(key) as Map<string, EdgeSource>).values()].sort(compareSources));
    }
    return out;
  }
}
