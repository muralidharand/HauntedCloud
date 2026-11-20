/**
 * Names and plan facts for the decoy generators (.kiro/steering/decoys.md, "Decoy kinds"): the tempting name
 * suggested from the plan, the collision rule, and the account id and Region the plan states. Nothing is ever
 * defaulted: an absent or ambiguous account id or Region gives no suggestion. Pure; no Node-only APIs.
 */
import { compareStrings } from '../graph/ids';
import { isObject } from '../remediation/fixes/common';
import { hasDecoyTag } from './recognise';
import { isRedacted, isUnknown, valueAt, type RawResource, type RawValue } from '../parsers/types';
/** The name of the decoy secret when the plan gives no better hint. */
export const DEFAULT_SECRET_NAME = 'prod/db-admin-backup';
export const SECRET_NAME_TAIL = 'db-admin-backup';
const literal = (v: RawValue | undefined): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
const tagsOf = (raw: RawResource): Record<string, string> => {
  const tags = valueAt(raw, 'tags');
  const out: Record<string, string> = {};
  if (isObject(tags)) for (const [k, v] of Object.entries(tags)) if (typeof v === 'string') out[k] = v;
  return out;
};
/** Literal names of the plan's Secrets Manager secrets, decoys excluded, sorted. */
export function secretNames(raws: readonly RawResource[]): string[] {
  return raws
    .filter((r) => r.awsType === 'aws_secretsmanager_secret' && !hasDecoyTag(tagsOf(r)))
    .map((r) => literal(valueAt(r, 'name')))
    .filter((n): n is string => n !== undefined)
    .sort(compareStrings);
}
/**
 * Literal names of EVERY Secrets Manager secret of the plan, sorted: real secrets, tagged resources that fail the
 * shape check (a tag never hides a real resource) and existing decoys (a second decoy with the same name would share
 * the first one's ARN pattern and alarm). Used by the collision rule.
 */
export function allSecretNames(raws: readonly RawResource[]): string[] {
  return raws
    .filter((r) => r.awsType === 'aws_secretsmanager_secret')
    .map((r) => literal(valueAt(r, 'name')))
    .filter((n): n is string => n !== undefined)
    .sort(compareStrings);
}
/**
 * Suggested name: the common slash-prefix of the plan's secret names (a single secret gives its directory) plus
 * `db-admin-backup`; no slash-prefix gives `prod/db-admin-backup`.
 */
export function suggestSecretName(raws: readonly RawResource[]): string {
  const dirs = secretNames(raws).map((n) => n.split('/').slice(0, -1));
  if (dirs.length === 0) return DEFAULT_SECRET_NAME;
  const first = dirs[0] as string[];
  let common = 0;
  while (common < first.length && dirs.every((d) => d[common] === first[common])) common += 1;
  const prefix = first.slice(0, common);
  return prefix.length === 0 ? DEFAULT_SECRET_NAME : `${prefix.join('/')}/${SECRET_NAME_TAIL}`;
}
/**
 * A name collides with an existing secret when it equals the name or prefixes it (the ARN pattern `<name>-*` and the
 * alarm wildcard `*<name>*` would then also match that secret).
 */
export const nameCollision = (name: string, existing: readonly string[]): string | undefined => existing.find((e) => e.startsWith(name));
const ACCOUNT_IN_ARN = /arn:aws[a-z-]*:[a-z0-9-]*:[a-z0-9-]*:(\d{12}):/g;
function collectStrings(value: RawValue | undefined, out: string[]): void {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) collectStrings(v, out);
  else if (value !== null && typeof value === 'object' && !isUnknown(value) && !isRedacted(value)) for (const v of Object.values(value)) collectStrings(v, out);
}
export interface Candidates {
  /** The single value the plan states, else undefined. */
  value?: string;
  /** Several values (none is prefilled), sorted. */
  choices: string[];
}
const candidatesOf = (values: Iterable<string>): Candidates => {
  const sorted = [...new Set(values)].sort(compareStrings);
  return sorted.length === 1 ? { value: sorted[0] as string, choices: [] } : { choices: sorted };
};
/** The account id the plan states: `mapOptions.accountId` when given, else the 12-digit ids found in ARN literals. */
export function planAccount(raws: readonly RawResource[], optionAccount?: string): Candidates {
  if (optionAccount !== undefined && /^\d{12}$/.test(optionAccount)) return { value: optionAccount, choices: [] };
  const found: string[] = [];
  for (const raw of raws) {
    const strings: string[] = [];
    collectStrings(raw.attributes, strings);
    for (const s of strings) for (const m of s.matchAll(ACCOUNT_IN_ARN)) found.push(m[1] as string);
  }
  return candidatesOf(found);
}
/** The Region the plan states: the provider `region` constants of its resources. */
export function planRegion(raws: readonly RawResource[]): Candidates {
  return candidatesOf(raws.map((r) => r.providerRegion).filter((r): r is string => r !== undefined));
}
