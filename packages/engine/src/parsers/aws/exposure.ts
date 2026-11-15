/**
 * Internet exposure derivations: pure functions the linker uses to decide whether a resource
 * is reachable from the internet (.kiro/steering/risk-scoring.md, "Internet exposure sources").
 *
 * Nothing here creates edges: the linker turns the answers into `fromInternet` relationships.
 * No Node-only APIs.
 */
import { compareStrings } from '../../graph/ids';
import { allows } from '../iam/evaluate';
import type { PolicyStatement } from '../iam/types';
import { isUnknown, valueAt, type RawResource, type RawValue } from '../types';
import { ADMIN_PORTS, NET_ALL_PORTS_OPEN, NET_SERVICE_PORT_OPEN, adminPortFact } from './facts';

// ---------------------------------------------------------------------------
// Security group ingress
// ---------------------------------------------------------------------------

export interface IngressRule {
  /** As written (`tcp`, `udp`, `-1`, `6`, ...). */
  protocol: string;
  /** `undefined` when the plan does not give a number. */
  fromPort: number | undefined;
  toPort: number | undefined;
  /** `0.0.0.0/0` or `::/0` for the rules this module returns. */
  cidr: string;
  /** Where the rule is written: the group (`ingress.<index>` of its plan array) or the standalone rule resource (empty path). */
  source: { address: string; attributePath: string };
}

export interface Ingress {
  /** Rules open to the internet, e.g. "ingress tcp 80 from 0.0.0.0/0", sorted. */
  open: string[];
  /** The same rules in structured form (same order is not guaranteed). */
  rules: IngressRule[];
  /** A CIDR attribute that could decide the exposure is Unknown. */
  unknown: boolean;
}

type PlainObject = { [key: string]: RawValue };

export const isWorldCidr = (cidr: string): boolean => cidr === '0.0.0.0/0' || cidr === '::/0';

const isPlainObject = (v: RawValue | undefined): v is PlainObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !isUnknown(v) && !(v as { redacted?: unknown }).redacted;

const stringsOf = (v: RawValue | undefined): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' ? [v] : []);

const hasUnknownElement = (v: RawValue | undefined): boolean => isUnknown(v) || (Array.isArray(v) && v.some((x) => isUnknown(x)));

const numberOrUndefined = (v: RawValue | undefined): number | undefined => (typeof v === 'number' ? v : undefined);

/** "ingress tcp 80 from 0.0.0.0/0": the text used in edge evidence. */
export function describeRule(rule: IngressRule): string {
  const protocol = rule.protocol === '-1' ? 'all' : rule.protocol;
  const { fromPort: from, toPort: to } = rule;
  const ports = from !== undefined && to !== undefined ? (from === to ? `${from}` : `${from}-${to}`) : '?';
  return `ingress ${protocol} ${ports} from ${rule.cidr}`;
}

function addRule(result: Ingress, protocol: string, from: RawValue | undefined, to: RawValue | undefined, cidrs: string[], source: IngressRule['source']): void {
  for (const cidr of cidrs) {
    if (!isWorldCidr(cidr)) continue;
    const rule: IngressRule = { protocol, fromPort: numberOrUndefined(from), toPort: numberOrUndefined(to), cidr, source };
    result.rules.push(rule);
    result.open.push(describeRule(rule));
  }
}

/**
 * World-open rules of one security group. `ruleResources` are the standalone rule resources that
 * belong to it (`aws_security_group_rule`, `aws_vpc_security_group_ingress_rule`).
 */
export function readIngress(sg: RawResource, ruleResources: readonly RawResource[] = []): Ingress {
  const result: Ingress = { open: [], rules: [], unknown: false };
  const ingress = valueAt(sg, 'ingress');
  if (isUnknown(ingress)) result.unknown = true;
  else if (Array.isArray(ingress)) {
    for (const [index, entry] of ingress.entries()) {
      if (!isPlainObject(entry)) continue;
      const cidr = entry.cidr_blocks;
      const v6 = entry.ipv6_cidr_blocks;
      if (hasUnknownElement(cidr) || hasUnknownElement(v6)) result.unknown = true;
      const protocol = typeof entry.protocol === 'string' ? entry.protocol : '?';
      addRule(result, protocol, entry.from_port, entry.to_port, [...stringsOf(cidr), ...stringsOf(v6)], { address: sg.address, attributePath: `ingress.${String(index)}` });
    }
  }

  for (const rule of ruleResources) {
    if (rule.awsType === 'aws_security_group_rule') {
      const type = valueAt(rule, 'type');
      if (type !== 'ingress') continue;
      const cidr = valueAt(rule, 'cidr_blocks');
      const v6 = valueAt(rule, 'ipv6_cidr_blocks');
      if (hasUnknownElement(cidr) || hasUnknownElement(v6)) result.unknown = true;
      const protocol = valueAt(rule, 'protocol');
      addRule(result, typeof protocol === 'string' ? protocol : '?', valueAt(rule, 'from_port'), valueAt(rule, 'to_port'), [...stringsOf(cidr), ...stringsOf(v6)], { address: rule.address, attributePath: '' });
    } else if (rule.awsType === 'aws_vpc_security_group_ingress_rule') {
      const v4 = valueAt(rule, 'cidr_ipv4');
      const v6 = valueAt(rule, 'cidr_ipv6');
      if (isUnknown(v4) || isUnknown(v6)) result.unknown = true;
      const protocol = valueAt(rule, 'ip_protocol');
      addRule(result, typeof protocol === 'string' ? protocol : '?', valueAt(rule, 'from_port'), valueAt(rule, 'to_port'), [...stringsOf(v4), ...stringsOf(v6)], { address: rule.address, attributePath: '' });
    }
  }
  result.open.sort(compareStrings);
  return result;
}

const PORT_PROTOCOLS = new Set(['tcp', 'udp', '6', '17']);

/** True when the rule covers every port: protocol `-1`/`all`, or a 0 to 65535 range. */
export function coversAllPorts(rule: IngressRule): boolean {
  if (rule.protocol === '-1' || rule.protocol.toLowerCase() === 'all') return true;
  return PORT_PROTOCOLS.has(rule.protocol.toLowerCase()) && rule.fromPort !== undefined && rule.toPort !== undefined && rule.fromPort <= 0 && rule.toPort >= 65535;
}

/**
 * Port findings for world-open rules (risk-scoring.md, "World-open port findings"):
 * `net:all-ports-open` for an all-ports rule (which gets NO per-port findings, it implies them),
 * `net:admin-port-open:<port>` for each admin port covered by an explicit tcp/udp range,
 * `net:service-port-open` when such a range also covers a non-admin port (used only by the fix cost rubric).
 * Sorted, without duplicates.
 */
export function portFindings(rules: readonly IngressRule[]): string[] {
  const found = new Set<string>();
  for (const rule of rules) {
    if (coversAllPorts(rule)) {
      found.add(NET_ALL_PORTS_OPEN);
      continue;
    }
    if (!PORT_PROTOCOLS.has(rule.protocol.toLowerCase()) || rule.fromPort === undefined || rule.toPort === undefined) continue;
    let adminInRange = 0;
    for (const port of ADMIN_PORTS) {
      if (rule.fromPort <= port && port <= rule.toPort) {
        found.add(adminPortFact(port));
        adminInRange++;
      }
    }
    // A public service port: the range holds at least one port that is not an admin port.
    if (rule.toPort - rule.fromPort + 1 > adminInRange) found.add(NET_SERVICE_PORT_OPEN);
  }
  return [...found].sort(compareStrings);
}

// ---------------------------------------------------------------------------
// S3
// ---------------------------------------------------------------------------

export const PUBLIC_ACLS: readonly string[] = Object.freeze(['public-read', 'public-read-write']);

/** Known ACL value that makes the bucket publicly readable. */
export const isPublicAcl = (acl: RawValue | undefined): boolean => typeof acl === 'string' && PUBLIC_ACLS.includes(acl);

export interface PublicAccessBlockFlags {
  block_public_acls?: RawValue;
  ignore_public_acls?: RawValue;
  block_public_policy?: RawValue;
  restrict_public_buckets?: RawValue;
}

export type S3Route = 'acl' | 'policy';

const ROUTE_FLAGS: Readonly<Record<S3Route, readonly (keyof PublicAccessBlockFlags)[]>> = Object.freeze({
  acl: ['block_public_acls', 'ignore_public_acls'],
  policy: ['block_public_policy', 'restrict_public_buckets'],
});

/**
 * The route is blocked when ANY of its two flags is a known `true` in ANY block resource of the bucket.
 * Unknown flags count as "not blocking" and are returned so the caller can add `unknown:<flag>`.
 */
export function routeBlock(blocks: readonly RawResource[], route: S3Route): { blocked: boolean; unknownFlags: string[] } {
  let blocked = false;
  const unknownFlags = new Set<string>();
  for (const block of blocks) {
    for (const flag of ROUTE_FLAGS[route]) {
      const value = valueAt(block, flag);
      if (value === true) blocked = true;
      else if (isUnknown(value)) unknownFlags.add(flag);
    }
  }
  return { blocked, unknownFlags: [...unknownFlags].sort(compareStrings) };
}

const isPublicPrincipal = (s: PolicyStatement): boolean =>
  !s.notPrincipal && (s.principals ?? []).some((p) => p.type === '*' || (p.type === 'AWS' && p.values.includes('*')));

/**
 * Bucket policy that lets everyone read: an `Allow` with Principal `*` whose actions cover a read probe.
 * `public`: unconditional. `conditional`: the statement has conditions (or a policy variable) we cannot evaluate.
 * Statements are tested against `s3:GetObject` on `<bucketArn>/*` and `s3:ListBucket` on `<bucketArn>`.
 */
export function publicReadPolicy(statements: readonly PolicyStatement[], bucketArn: string): { result: 'public' | 'conditional' | 'none'; statement?: PolicyStatement } {
  let conditional: PolicyStatement | undefined;
  for (const statement of statements) {
    if (statement.effect !== 'Allow' || !isPublicPrincipal(statement)) continue;
    // Principals are checked above; `allows` decides the action/resource/condition part.
    const verdicts = [allows([statement], 's3:GetObject', `${bucketArn}/*`), allows([statement], 's3:ListBucket', bucketArn)];
    if (verdicts.includes('allow')) return { result: 'public', statement };
    if (verdicts.includes('unknown') && conditional === undefined) conditional = statement;
  }
  return conditional === undefined ? { result: 'none' } : { result: 'conditional', statement: conditional };
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export interface SnapshotPermission {
  /** `all` makes the snapshot public (EBS create-volume permission group, RDS `all` share). */
  group?: string;
  userId?: string;
}

/**
 * Public snapshot: any permission entry for group `all`. The Terraform AWS provider has no argument that
 * sets this (only account ids), so plan.json never produces it; this function is for sources that read
 * live or CLI JSON (`describe-snapshot-attribute`, `describe-db-snapshot-attributes`).
 */
export function isPublicSnapshot(permissions: readonly SnapshotPermission[]): boolean {
  return permissions.some((p) => p.group === 'all');
}
