/**
 * The sensitivity defaults from .kiro/steering/graph-model.md ("Sensitivity rule").
 * The ONLY place these values live. Sources (parsers) call `defaultSensitivity` when they build a
 * NormalizedResource; the GraphBuilder itself only defaults an unset sensitivity to 0.
 *
 *  - a `data` node whose tags contain "pii", "customer" or "secret" (in a tag key or a tag value,
 *    case-insensitive substring match) gets 0.9;
 *  - a data or secret node with a prod or production tag token (key or value, case-insensitive,\n *    whole token: split on non-alphanumerics, so nv=prod and prod-eu match, product does not) gets 0.5,\n *    below CROWN_JEWEL_THRESHOLD, so it never makes a crown jewel on its own;\n *  - every secret node gets 0.9, whatever its tags;
 *  - tags on any other node type do not set sensitivity.
 *
 * Rules combine with max (pii + prod = 0.9). A resource may still declare a higher value; callers take the maximum.
 * No Node-only APIs.
 */
import type { NodeType } from './model';

/** Sensitivity given by the rule below. */
export const DEFAULT_SENSITIVITY = 0.9;

/** Automatic crown jewels: `data` and `secret` nodes with at least this sensitivity. */
export const CROWN_JEWEL_THRESHOLD = 0.7;

/** Sensitivity of a prod / production tag: below the crown jewel threshold on purpose. */
export const PROD_SENSITIVITY = 0.5;

/** Whole-token words of the prod rule. */
export const PROD_TAG_TOKENS: readonly string[] = Object.freeze(['prod', 'production']);

export const SENSITIVE_TAG_WORDS: readonly string[] = Object.freeze(['pii', 'customer', 'secret']);

function hasSensitiveWord(text: string): boolean {
  const lower = text.toLowerCase();
  return SENSITIVE_TAG_WORDS.some((word) => lower.includes(word));
}

/** True when a tag key or tag value contains one of the sensitive words. */
export function hasSensitiveTag(tags: Readonly<Record<string, string>>): boolean {
  for (const key of Object.keys(tags)) {
    if (hasSensitiveWord(key) || hasSensitiveWord(String(tags[key]))) return true;
  }
  return false;
}

function hasProdToken(text: string): boolean {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((token) => PROD_TAG_TOKENS.includes(token));
}

/** True when a tag key or tag value contains the token prod or production. */
export function hasProdTag(tags: Readonly<Record<string, string>>): boolean {
  for (const key of Object.keys(tags)) {
    if (hasProdToken(key) || hasProdToken(String(tags[key]))) return true;
  }
  return false;
}

/** The default sensitivity of a node of `type` with `tags` (0 when the rule gives none). */
export function defaultSensitivity(type: NodeType, tags: Readonly<Record<string, string>> = {}): number {
  if (type === 'secret') return DEFAULT_SENSITIVITY;
  if (type === 'data' && hasSensitiveTag(tags)) return DEFAULT_SENSITIVITY;
  if (type === 'data' && hasProdTag(tags)) return PROD_SENSITIVITY;
  return 0;
}
