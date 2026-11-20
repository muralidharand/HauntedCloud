/**
 * AWS mapper: RawResource[] -> MappedResource[] (nodes) plus folded satellites.
 *
 * Knows AWS semantics, not file formats. Decides node type/subtype/name/tags, records
 * security-relevant facts as findings (ids in `facts.ts`), and parses IAM policies.
 * It does NOT create relationships (the linker does) and does NOT compute reachability.
 * `exposure` is left unset: exposure facts are findings, because no numeric exposure scale
 * is defined in the shared steering files. `sensitivity` comes from the shared rule in
 * graph/sensitivity.ts (the GraphBuilder does NOT apply it; it only defaults an unset value to 0).
 *
 * No Node-only APIs.
 */
import { compareStrings } from '../../graph/ids';
import type { NormalizedResource } from '../../graph/model';
import type { SourceError } from '../../graph/resource';
import { defaultSensitivity } from '../../graph/sensitivity';
import { parsePolicyDocument } from '../iam/policy';
import type { PolicyStatement } from '../iam/types';
import { isRedacted, isUnknown, refsAt, valueAt, type MappedResource, type RawResource, type RawValue } from '../types';
import { DECOY_TAG_KEY, recogniseDecoys } from '../../decoys/recognise';
import { FACTS, VULN_TAG_KEY, unknownFact, vulnFact } from './facts';
import { loggingFactsOf } from './logging-facts';
import { classifyType } from './type-map';

export interface MapOptions {
  /** Source id used in Diagnostics (default "mapper"). */
  sourceId?: string;
}

export interface SkippedSummary {
  /** Unsupported resource types and how many resources were skipped. */
  unsupported: Record<string, number>;
  /** Context-only types skipped silently. */
  context: Record<string, number>;
}

export interface MapResult {
  /** Resources that became nodes, sorted by address. */
  nodes: MappedResource[];
  /** Folded resources (security groups, listeners, methods, ...) that the linker still reads, sorted by address. */
  satellites: RawResource[];
  skipped: SkippedSummary;
  errors: SourceError[];
}

// ---------------------------------------------------------------------------
// Attribute helpers
// ---------------------------------------------------------------------------

type PlainObject = { [key: string]: RawValue };

function isPlainObject(v: RawValue | undefined): v is PlainObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !isUnknown(v) && !isRedacted(v);
}

const str = (raw: RawResource, path: string): string | undefined => {
  const v = valueAt(raw, path);
  return typeof v === 'string' && v.length > 0 ? v : undefined;
};

/** `true` / `false`, 'unknown' when the value is an Unknown sentinel, undefined when absent or null. */
function flag(raw: RawResource, path: string): boolean | 'unknown' | undefined {
  const v = valueAt(raw, path);
  if (typeof v === 'boolean') return v;
  if (isUnknown(v)) return 'unknown';
  return undefined;
}

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

/** String tags from `tags_all`, overlaid by `tags` (non-string and Unknown values are dropped). */
function tagsOf(raw: RawResource): Record<string, string> {
  const out: Record<string, string> = {};
  for (const path of ['tags_all', 'tags']) {
    const v = valueAt(raw, path);
    if (!isPlainObject(v)) continue;
    for (const key of Object.keys(v)) {
      const value = v[key];
      if (typeof value === 'string') setOwn(out, key, value);
    }
  }
  return out;
}

const NAME_ATTRIBUTES = ['name', 'function_name', 'identifier', 'bucket', 'agent_name'];

function nameOf(raw: RawResource, tags: Record<string, string>): string {
  if (Object.prototype.hasOwnProperty.call(tags, 'Name') && tags.Name) return tags.Name;
  for (const attribute of NAME_ATTRIBUTES) {
    const v = str(raw, attribute);
    if (v !== undefined) return v;
  }
  return raw.address;
}

const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort(compareStrings);

// ---------------------------------------------------------------------------
// Per-type facts
// ---------------------------------------------------------------------------

function ec2Findings(raw: RawResource, add: (f: string) => void): void {
  const tokens = valueAt(raw, 'metadata_options.0.http_tokens');
  if (tokens === 'optional') add(FACTS.EC2_IMDSV1);
  else if (isUnknown(tokens)) add(unknownFact('metadata_options.http_tokens'));
  const publicIp = flag(raw, 'associate_public_ip_address');
  if (publicIp === true) add(FACTS.EC2_PUBLIC_IP);
  else if (publicIp === 'unknown') add(unknownFact('associate_public_ip_address'));
}

function lbFindings(raw: RawResource, add: (f: string) => void): void {
  // The provider default for `internal` is false, so an absent value means internet facing.
  const internal = flag(raw, 'internal');
  if (internal === 'unknown') add(unknownFact('internal'));
  else if (internal !== true) add(FACTS.LB_INTERNET_FACING);
}

function lambdaUrlFindings(raw: RawResource, add: (f: string) => void): void {
  const auth = valueAt(raw, 'authorization_type');
  if (auth === 'NONE') add(FACTS.LAMBDA_URL_AUTH_NONE);
  else if (isUnknown(auth)) add(unknownFact('authorization_type'));
}

function apiFindings(methods: readonly RawResource[], add: (f: string) => void): void {
  for (const method of methods) {
    const auth = valueAt(method, 'authorization');
    if (auth === 'NONE') {
      const authorizer = valueAt(method, 'authorizer_id');
      if (authorizer === undefined || authorizer === null) add(FACTS.APIGW_METHOD_NO_AUTH);
    } else if (isUnknown(auth)) {
      add(unknownFact('authorization'));
    }
  }
}

function rdsFindings(raw: RawResource, referencedBySecret: boolean, add: (f: string) => void): void {
  const publicly = flag(raw, 'publicly_accessible');
  if (publicly === true) add(FACTS.RDS_PUBLICLY_ACCESSIBLE);
  else if (publicly === 'unknown') add(unknownFact('publicly_accessible'));

  // Only an explicit `false` is reported: an absent value depends on account defaults and snapshots.
  const encrypted = flag(raw, 'storage_encrypted');
  if (encrypted === false) add(FACTS.RDS_UNENCRYPTED);
  else if (encrypted === 'unknown') add(unknownFact('storage_encrypted'));

  if (flag(raw, 'iam_database_authentication_enabled') === 'unknown') add(unknownFact('iam_database_authentication_enabled'));

  if (flag(raw, 'manage_master_user_password') === true && !referencedBySecret) add(FACTS.RDS_MANAGED_MASTER_SECRET);
}

function s3Findings(raw: RawResource, add: (f: string) => void): void {
  const acl = valueAt(raw, 'acl');
  if (acl === 'public-read' || acl === 'public-read-write') add(FACTS.S3_PUBLIC_ACL);
}

// ---------------------------------------------------------------------------
// Mapper
// ---------------------------------------------------------------------------

export function mapResources(raws: readonly RawResource[], options: MapOptions = {}): MapResult {
  const sourceId = options.sourceId ?? 'mapper';
  const errors: SourceError[] = [];
  const unsupported = new Map<string, number>();
  const context = new Map<string, number>();
  const nodeRaws: RawResource[] = [];
  const satellites: RawResource[] = [];

  for (const raw of raws) {
    const info = classifyType(raw.awsType);
    if (info === undefined) unsupported.set(raw.awsType, (unsupported.get(raw.awsType) ?? 0) + 1);
    else if (info.role === 'context') context.set(raw.awsType, (context.get(raw.awsType) ?? 0) + 1);
    else if (info.role === 'satellite') satellites.push(raw);
    else nodeRaws.push(raw);
  }
  for (const type of [...unsupported.keys()].sort(compareStrings)) {
    const count = unsupported.get(type) as number;
    errors.push({
      source: sourceId,
      message: `resource type "${type}" is not supported and was skipped (${count} resource${count === 1 ? '' : 's'})`,
      severity: 'warning',
    });
  }

  satellites.sort((a, b) => compareStrings(a.address, b.address));
  nodeRaws.sort((a, b) => compareStrings(a.address, b.address));

  // Satellites by the owner they point at (forward references), e.g. methods -> REST API.
  const satellitesOf = (ownerAddress: string, satelliteType: string): RawResource[] =>
    satellites.filter((s) => {
      const owner = classifyType(s.awsType);
      return s.awsType === satelliteType && owner?.role === 'satellite' && owner.owner !== undefined && refsAt(s, owner.owner.path).includes(ownerAddress);
    });

  // Does any secret resource reference this address? (RDS managed master password check.)
  const secretReferences = (address: string): boolean =>
    raws.some((r) => r.awsType.startsWith('aws_secretsmanager_secret') && Object.values(r.refs).some((list) => list.includes(address)));

  const taskDefinitions = new Map(satellites.filter((s) => s.awsType === 'aws_ecs_task_definition').map((s) => [s.address, s]));

  const rawsByAddress = new Map(raws.map((r) => [r.address, r]));

  // Decoys (lantern-traps): tag AND shape. A tagged resource that fails the shape stays an ordinary resource.
  const recognition = recogniseDecoys(raws, tagsOf);
  for (const address of recognition.mismatches) {
    const found = rawsByAddress.get(address) as RawResource;
    errors.push({
      source: sourceId,
      code: 'decoy-shape-mismatch',
      message: `${address}: carries the tag ${DECOY_TAG_KEY} but is not a decoy (a secret whose value is generated by aws_secretsmanager_random_password); it is kept as a normal resource`,
      file: found.source.file,
      line: found.source.line,
      severity: 'warning',
    });
  }

  const nodes: MappedResource[] = [];
  for (const raw of nodeRaws) {
    const info = classifyType(raw.awsType);
    if (info?.role !== 'node') continue;

    let tags = tagsOf(raw);
    const findings = new Set<string>();
    const add = (f: string): void => void findings.add(f);
    let statements: PolicyStatement[] = [];
    let trust: PolicyStatement[] = [];

    const parsePolicyAttribute = (path: string): PolicyStatement[] => {
      const value = valueAt(raw, path);
      if (value === undefined || value === null) return [];
      const result = parsePolicyDocument(value, raw.source, sourceId, path);
      for (const e of result.errors) errors.push({ ...e, message: `${raw.address}: ${e.message}` });
      if (result.unknownPolicy) add(FACTS.UNKNOWN_POLICY);
      return result.statements;
    };

    switch (raw.awsType) {
      case 'aws_instance':
        ec2Findings(raw, add);
        break;
      case 'aws_lb':
        lbFindings(raw, add);
        break;
      case 'aws_lambda_function_url':
        lambdaUrlFindings(raw, add);
        break;
      case 'aws_api_gateway_rest_api':
        apiFindings(satellitesOf(raw.address, 'aws_api_gateway_method'), add);
        break;
      case 'aws_db_instance':
        rdsFindings(raw, secretReferences(raw.address), add);
        break;
      case 'aws_s3_bucket':
        s3Findings(raw, add);
        break;
      case 'aws_iam_role':
        trust = parsePolicyAttribute('assume_role_policy');
        break;
      case 'aws_iam_role_policy':
      case 'aws_iam_policy':
        statements = parsePolicyAttribute('policy');
        break;
      case 'aws_ecs_service': {
        // The task definition's tags sit underneath the service's own tags (service wins).
        const definitionAddress = refsAt(raw, 'task_definition').find((a) => taskDefinitions.has(a));
        const definition = definitionAddress === undefined ? undefined : taskDefinitions.get(definitionAddress);
        if (definition !== undefined) tags = { ...tagsOf(definition), ...tags };
        break;
      }
      default:
        break;
    }

    // A scanner tag on a workload is vulnerability evidence: a finding, never an edge weight.
    const advisory = tags[VULN_TAG_KEY];
    if (info.type === 'compute' && advisory !== undefined && advisory !== '') add(vulnFact(advisory));

    const draft: NormalizedResource = {
      address: raw.address,
      type: info.type,
      subtype: info.subtype,
      name: nameOf(raw, tags),
      source: { file: raw.source.file, line: raw.source.line },
      tags,
      findings: sorted(findings),
      relationships: [],
      fromInternet: [],
    };
    // Detection facts (logging configuration, stated region, network placement): facts only, no edges or findings.
    const stages = raw.awsType === 'aws_api_gateway_rest_api' ? satellitesOf(raw.address, 'aws_api_gateway_stage') : [];
    const detection = loggingFactsOf(raw, rawsByAddress, stages);
    if (detection.facts !== undefined) draft.detection = detection.facts;
    for (const message of detection.warnings) {
      errors.push({ source: sourceId, message, file: raw.source.file, line: raw.source.line, severity: 'warning' });
    }
    if (recognition.decoys.has(raw.address)) {
      // A decoy has sensitivity 0 whatever its name or tags: the shared rule is skipped (decoys.md).
      draft.decoy = true;
      errors.push({
        source: sourceId,
        code: 'decoy-recognised',
        message: `${raw.address}: recognised as a decoy (${recognition.decoys.get(raw.address) as string}); it is not a crown jewel and takes no part in attack paths`,
        file: raw.source.file,
        line: raw.source.line,
        severity: 'info',
      });
    } else {
      // The shared sensitivity rule (graph/sensitivity.ts); the builder only defaults an unset value to 0.
      const sensitivity = defaultSensitivity(info.type, tags);
      if (sensitivity > 0) draft.sensitivity = sensitivity;
    }
    nodes.push({ raw, draft, statements, trust });
  }

  errors.sort(
    (a, b) =>
      compareStrings(a.file ?? '', b.file ?? '') ||
      (a.line ?? 0) - (b.line ?? 0) ||
      compareStrings(a.severity ?? 'error', b.severity ?? 'error') ||
      compareStrings(a.message, b.message),
  );

  return {
    nodes,
    satellites,
    skipped: { unsupported: Object.fromEntries(unsupported), context: Object.fromEntries(context) },
    errors,
  };
}
