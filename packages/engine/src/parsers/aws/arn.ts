/**
 * ARNs for `allows()` calls. Rules: .kiro/steering/iac-parsing.md ("ARNs for `allows` calls").
 *
 *  1. The planned `arn` value, when present, a string and not Unknown (resources that already
 *     exist in state have real ARNs in the plan). It is never overridden.
 *  2. Otherwise a synthesized ARN from the resource's name, region and account.
 *
 * Generated ids (secret suffix, agent id, key id, RDS resource id) cannot be known for new
 * resources; they are placeholders, and `exactArnWarnings` reports policies whose exact ARNs
 * therefore cannot match. No Node-only APIs.
 */
import { compareStrings } from '../../graph/ids';
import type { SourceError } from '../../graph/resource';
import { RDS_DBI_PLACEHOLDER } from './action-classes';
import { valueAt, type RawResource } from '../types';
import type { PolicyStatement } from '../iam/types';

export const DEFAULT_ACCOUNT = '123456789012';
export const DEFAULT_REGION = 'us-east-1';
const SECRET_SUFFIX_PLACEHOLDER = 'AAAAAA';
const AGENT_ID_PLACEHOLDER = 'AAAAAAAAAA';
const KMS_KEY_ID_PLACEHOLDER = '00000000-0000-0000-0000-000000000000';

export interface ArnContext {
  account: string;
  /** Warnings about account detection (several accounts, invalid option). */
  warnings: SourceError[];
}

export interface ResolvedArn {
  arn: string;
  source: 'planned' | 'synthesized';
  /** For synthesized ARNs with a generated id: the ARN up to that id. */
  stem?: string;
}

const ACCOUNT_IN_ARN = /arn:aws[a-z-]*:[a-z0-9-]*:[a-z0-9-]*:(\d{12}):/g;

/** Choose the account id for synthesized ARNs. */
export function makeArnContext(
  statementSets: ReadonlyArray<readonly PolicyStatement[]>,
  options: { accountId?: string } = {},
  sourceId = 'linker',
): ArnContext {
  const warnings: SourceError[] = [];
  if (options.accountId !== undefined) {
    if (/^\d{12}$/.test(options.accountId)) return { account: options.accountId, warnings };
    warnings.push({ source: sourceId, message: `option accountId "${options.accountId}" is not a 12-digit account id; ignored`, severity: 'warning' });
  }

  const counts = new Map<string, number>();
  const scan = (text: string): void => {
    for (const m of text.matchAll(ACCOUNT_IN_ARN)) counts.set(m[1] as string, (counts.get(m[1] as string) ?? 0) + 1);
  };
  for (const set of statementSets) {
    for (const s of set) {
      for (const text of [...s.resources, ...s.actions, ...(s.principals ?? []).flatMap((p) => p.values)]) scan(text);
    }
  }

  if (counts.size === 0) return { account: DEFAULT_ACCOUNT, warnings };
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || compareStrings(a[0], b[0]));
  const chosen = ranked[0]![0];
  if (ranked.length > 1) {
    warnings.push({
      source: sourceId,
      message: `policies mention several account ids (${ranked.map((r) => r[0]).sort(compareStrings).join(', ')}); using ${chosen} for synthesized ARNs (set the accountId option to choose)`,
      severity: 'warning',
    });
  }
  return { account: chosen, warnings };
}

/** Region of a resource: its own `region` value, else the provider's constant region, else us-east-1. */
export function regionOf(raw: RawResource): string {
  const own = valueAt(raw, 'region');
  if (typeof own === 'string' && own.length > 0) return own;
  return raw.providerRegion ?? DEFAULT_REGION;
}

/**
 * Region a resource states: its own `region` value, else the provider's constant region, else
 * undefined. Never falls back to `us-east-1` (that fallback is for ARN synthesis only, `regionOf`).
 */
export function statedRegionOf(raw: RawResource): string | undefined {
  const own = valueAt(raw, 'region');
  if (typeof own === 'string' && own.length > 0) return own;
  return raw.providerRegion !== undefined && raw.providerRegion.length > 0 ? raw.providerRegion : undefined;
}

const str = (raw: RawResource, path: string): string | undefined => {
  const v = valueAt(raw, path);
  return typeof v === 'string' && v.length > 0 ? v : undefined;
};

/** Attribute that holds the planned ARN, by type (default `arn`). */
const PLANNED_ARN_ATTRIBUTE: Readonly<Record<string, string>> = { aws_bedrockagent_agent: 'agent_arn' };

function iamPath(raw: RawResource): string {
  const path = str(raw, 'path') ?? '/';
  return path.endsWith('/') ? path : `${path}/`;
}

/** Synthesize an ARN from known attributes; undefined when the name is not known. */
function synthesize(raw: RawResource, ctx: ArnContext): ResolvedArn | undefined {
  const region = regionOf(raw);
  const account = ctx.account;
  const make = (arn: string, stem?: string): ResolvedArn => (stem === undefined ? { arn, source: 'synthesized' } : { arn, source: 'synthesized', stem });

  switch (raw.awsType) {
    case 'aws_iam_role': {
      const name = str(raw, 'name');
      return name === undefined ? undefined : make(`arn:aws:iam::${account}:role${iamPath(raw)}${name}`);
    }
    case 'aws_iam_user': {
      const name = str(raw, 'name');
      return name === undefined ? undefined : make(`arn:aws:iam::${account}:user${iamPath(raw)}${name}`);
    }
    case 'aws_iam_policy': {
      const name = str(raw, 'name');
      return name === undefined ? undefined : make(`arn:aws:iam::${account}:policy${iamPath(raw)}${name}`);
    }
    case 'aws_iam_instance_profile': {
      const name = str(raw, 'name');
      return name === undefined ? undefined : make(`arn:aws:iam::${account}:instance-profile${iamPath(raw)}${name}`);
    }
    case 'aws_s3_bucket': {
      const bucket = str(raw, 'bucket');
      return bucket === undefined ? undefined : make(`arn:aws:s3:::${bucket}`);
    }
    case 'aws_secretsmanager_secret': {
      const name = str(raw, 'name');
      if (name === undefined) return undefined;
      const stem = `arn:aws:secretsmanager:${region}:${account}:secret:${name}-`;
      return make(stem + SECRET_SUFFIX_PLACEHOLDER, stem);
    }
    case 'aws_lambda_function': {
      const name = str(raw, 'function_name');
      return name === undefined ? undefined : make(`arn:aws:lambda:${region}:${account}:function:${name}`);
    }
    case 'aws_dynamodb_table': {
      const name = str(raw, 'name');
      return name === undefined ? undefined : make(`arn:aws:dynamodb:${region}:${account}:table/${name}`);
    }
    case 'aws_db_instance': {
      const id = str(raw, 'identifier');
      return id === undefined ? undefined : make(`arn:aws:rds:${region}:${account}:db:${id}`);
    }
    case 'aws_bedrockagent_agent': {
      const stem = `arn:aws:bedrock:${region}:${account}:agent/`;
      return make(stem + AGENT_ID_PLACEHOLDER, stem);
    }
    case 'aws_kms_key': {
      const stem = `arn:aws:kms:${region}:${account}:key/`;
      return make(stem + KMS_KEY_ID_PLACEHOLDER, stem);
    }
    default:
      return undefined;
  }
}

/** Planned `arn` first, synthesized second; undefined when neither is possible. */
export function resolveArn(raw: RawResource, ctx: ArnContext): ResolvedArn | undefined {
  const planned = str(raw, PLANNED_ARN_ATTRIBUTE[raw.awsType] ?? 'arn');
  if (planned !== undefined) return { arn: planned, source: 'planned' };
  return synthesize(raw, ctx);
}

/**
 * The `rds-db` user ARN for `rds-db:connect` probes. The database resource id (`db-...`) is the
 * planned `resource_id` when known, otherwise a placeholder (and then exact ARNs cannot match).
 */
export function dbUserArn(raw: RawResource, ctx: ArnContext): ResolvedArn {
  const region = regionOf(raw);
  const user = str(raw, 'username') ?? 'USER';
  const id = str(raw, 'resource_id');
  const stem = `arn:aws:rds-db:${region}:${ctx.account}:dbuser:`;
  if (id !== undefined) return { arn: `${stem}${id}/${user}`, source: 'planned' };
  return { arn: `${stem}${RDS_DBI_PLACEHOLDER}/${user}`, source: 'synthesized', stem };
}

export interface ResolvedResourceArn {
  /** Address of the resource the ARN belongs to. */
  address: string;
  resolved: ResolvedArn;
}

export interface PolicyOwner {
  /** Address of the resource that owns the policy (for example the inline policy resource). */
  owner: string;
  statements: readonly PolicyStatement[];
}

const HAS_WILDCARD_OR_VARIABLE = /[*?]|\$\{/;

/**
 * Warn about exact ARNs that cannot match a synthesized ARN because of a generated id:
 * a Resource entry with no wildcard that starts with a synthesized ARN's stem, is longer than the
 * stem and differs from the synthesized ARN. Never for planned ARNs and never for wildcard patterns.
 */
export function exactArnWarnings(
  resolved: readonly ResolvedResourceArn[],
  policies: readonly PolicyOwner[],
  sourceId = 'linker',
): SourceError[] {
  const withStem = resolved.filter((r) => r.resolved.source === 'synthesized' && r.resolved.stem !== undefined);
  if (withStem.length === 0) return [];

  const seen = new Set<string>();
  const out: SourceError[] = [];
  for (const policy of policies) {
    policy.statements.forEach((s, index) => {
      if (s.notResource) return;
      const label = s.sid !== undefined ? `"${s.sid}"` : `#${index}`;
      for (const entry of s.resources) {
        if (HAS_WILDCARD_OR_VARIABLE.test(entry)) continue;
        for (const r of withStem) {
          const stem = r.resolved.stem as string;
          if (!entry.startsWith(stem) || entry.length <= stem.length || entry === r.resolved.arn) continue;
          const key = `${policy.owner}\u0000${label}\u0000${entry}\u0000${r.address}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({
            source: sourceId,
            message: `policy ${policy.owner} statement ${label} has the exact ARN "${entry}" for ${r.address}; the plan has no generated id for it, so it cannot be matched and an edge may be missing`,
            file: s.source.file,
            line: s.source.line,
            severity: 'warning',
          });
        }
      }
    });
  }
  return out.sort((a, b) => compareStrings(a.file ?? '', b.file ?? '') || compareStrings(a.message, b.message));
}
