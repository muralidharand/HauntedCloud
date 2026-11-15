/**
 * Helpers shared by the generators that edit IAM policy statements.
 *
 * No Node-only APIs.
 */
import { listCrownJewels } from '../../analysis/basics';
import { FACTS } from '../../parsers/aws/facts';
import { resolveArn } from '../../parsers/aws/arn';
import { globMatch } from '../../parsers/iam/match';
import { isUnknown, type RawResource, type RawValue } from '../../parsers/types';
import type { Node } from '../../graph/model';
import { compareStrings } from '../../graph/ids';
import { addressOf, type RemediationContext } from '../context';
import type { ParameterValue } from '../types';

export type JsonObject = Record<string, unknown>;
export const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

/** String entries of a policy field written as a string or a list. */
export function entriesOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  return [];
}

export const unique = (items: readonly string[]): string[] => [...new Set(items)];

/** The statements of the policy document held by `attribute` of `raw`, in document order; `undefined` when it cannot be read. */
export function policyStatements(raw: RawResource, attribute: string): JsonObject[] | undefined {
  const value = raw.attributes[attribute];
  if (value === undefined || isUnknown(value)) return undefined;
  let doc: unknown = value;
  if (typeof value === 'string') {
    try {
      doc = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!isObject(doc)) return undefined;
  const s = doc.Statement;
  const list = Array.isArray(s) ? s : isObject(s) ? [s] : undefined;
  if (list === undefined || !list.every(isObject)) return undefined;
  return list as JsonObject[];
}

/** Does any of `patterns` (IAM glob, case-sensitive) match any of `texts`? */
export const anyGlobMatch = (patterns: readonly string[], texts: readonly string[]): boolean =>
  patterns.some((p) => texts.some((t) => globMatch(p, t, false)));

/** The ARNs an edge target can be reached by in a policy: its ARN, and `arn/*` for a bucket. */
export function targetArns(ctx: RemediationContext, nodeId: string): string[] {
  const node = ctx.nodeById.get(nodeId);
  const raw = ctx.resources.get(addressOf(nodeId));
  if (node === undefined || raw === undefined) return [];
  const arn = resolveArn(raw, ctx.arnContext)?.arn;
  if (arn === undefined) return [];
  return node.subtype === 's3' ? [arn, `${arn}/*`] : [arn];
}

/** Value of a policy field after `matching` entries were replaced by `values` (kept entries first, values once, no duplicates). */
export function replacedEntries(original: unknown, matching: readonly string[], values: readonly string[]): RawValue {
  const kept = entriesOf(original).filter((e) => !matching.includes(e));
  const next = unique([...kept, ...values]);
  return Array.isArray(original) || next.length > 1 ? next : (next[0] ?? '');
}

export const toList = (value: ParameterValue | undefined): string[] => (value === undefined ? [] : Array.isArray(value) ? [...value] : [value]);

const jewelSet = (ctx: RemediationContext): Set<string> => new Set(listCrownJewels(ctx.scan.graph, ctx.scan.crownJewelPins));

/** Sensitivity from which a resource is never prefilled as a suggestion (below the crown jewel threshold on purpose). */
export const SUGGESTION_MAX_SENSITIVITY = 0.5;
/** A Terraform state bucket holds credentials; naming it as the place an identity should keep access is never a safe default. */
const STATE_BUCKET = /tfstate|terraform[-_ ]?state|tf[-_ ]state/i;

function textsOf(node: Node, raw: RawResource | undefined): string[] {
  const out = [node.id, node.name];
  for (const [key, value] of Object.entries(node.tags)) out.push(key, String(value));
  if (raw !== undefined) {
    out.push(raw.address);
    for (const attribute of ['bucket', 'name', 'identifier', 'function_name']) {
      const v = raw.attributes[attribute];
      if (typeof v === 'string') out.push(v);
    }
  }
  return out;
}

/**
 * The safety rule for prefilled suggestions, for every generator: a candidate is never suggested when it is a
 * crown jewel, has sensitivity at or above `SUGGESTION_MAX_SENSITIVITY`, or looks like a Terraform state bucket
 * (its name, address or tags contain tfstate, terraform-state or tf_state). Such a candidate is not offered at all,
 * not even as a choice.
 */
export function isSafeSuggestion(ctx: RemediationContext, node: Node, raw: RawResource | undefined): boolean {
  if (jewelSet(ctx).has(node.id)) return false;
  if (node.sensitivity >= SUGGESTION_MAX_SENSITIVITY) return false;
  return !textsOf(node, raw).some((text) => STATE_BUCKET.test(text));
}

export interface Candidate {
  address: string;
  /** The ARN entries a statement would carry for it (`arn`, and `arn/*` for a bucket). */
  arns: string[];
}

/** Resources of the same kind as `target` that are not crown jewels and not the target itself, sorted by address. */
export function sameServiceCandidates(ctx: RemediationContext, target: Node): Candidate[] {
  const out: Candidate[] = [];
  for (const node of ctx.scan.graph.nodes) {
    if (node.type !== target.type || node.subtype !== target.subtype || node.id === target.id) continue;
    const address = addressOf(node.id);
    const raw = ctx.resources.get(address);
    if (!isSafeSuggestion(ctx, node, raw)) continue;
    const arn = raw === undefined ? undefined : resolveArn(raw, ctx.arnContext)?.arn;
    if (arn === undefined) continue;
    out.push({ address, arns: node.subtype === 's3' ? [arn, `${arn}/*`] : [arn] });
  }
  return out.sort((a, b) => compareStrings(a.address, b.address));
}

/** Non-admin roles of the plan (an identity of subtype `role` without the admin-equivalent finding), sorted by address. */
export function nonAdminRoles(ctx: RemediationContext): Candidate[] {
  const out: Candidate[] = [];
  for (const node of ctx.scan.graph.nodes) {
    if (node.type !== 'identity' || node.subtype !== 'role' || node.findings.includes(FACTS.IAM_ADMIN_EQUIVALENT)) continue;
    const address = addressOf(node.id);
    const raw = ctx.resources.get(address);
    if (!isSafeSuggestion(ctx, node, raw)) continue;
    const arn = raw === undefined ? undefined : resolveArn(raw, ctx.arnContext)?.arn;
    if (arn !== undefined) out.push({ address, arns: [arn] });
  }
  return out.sort((a, b) => compareStrings(a.address, b.address));
}

/** Suggestion and choices from candidates: prefilled only when there is exactly one. */
export function suggestionFrom(candidates: readonly Candidate[]): { suggestion?: { value: string[]; note: string; hclRef: string }; choices?: string[][] } {
  if (candidates.length === 1) {
    const only = candidates[0] as Candidate;
    return { suggestion: { value: only.arns, note: 'Suggested from the plan: confirm this value (and the account id).', hclRef: `${only.address}.arn` } };
  }
  if (candidates.length > 1) return { choices: candidates.map((c) => c.arns) };
  return {};
}
