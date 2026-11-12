/**
 * `allows`: the only function that decides whether an identity-based statement set permits
 * an action on a resource. Rules: .kiro/steering/iac-parsing.md ("allows").
 *
 * Imports only the matcher and types. It never reads the bundled action list, so it is
 * correct for any action string, any service, `Action: "*"` and NotAction.
 * Out of scope: permission boundaries, SCPs, session policies, resource policies.
 */
import { matchPattern, type Tri } from './match';
import type { PolicyStatement } from './types';

export type AllowsResult = 'allow' | 'deny' | 'unknown';

function anyMatch(patterns: readonly string[], text: string, fold: boolean): Tri {
  let maybe = false;
  for (const pattern of patterns) {
    const m = matchPattern(pattern, text, fold);
    if (m === 'match') return 'match';
    if (m === 'maybe') maybe = true;
  }
  return maybe ? 'maybe' : 'no-match';
}

function invert(t: Tri): Tri {
  return t === 'match' ? 'no-match' : t === 'no-match' ? 'match' : 'maybe';
}

function both(a: Tri, b: Tri): Tri {
  if (a === 'no-match' || b === 'no-match') return 'no-match';
  return a === 'maybe' || b === 'maybe' ? 'maybe' : 'match';
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function isUsable(s: unknown): s is PolicyStatement {
  if (typeof s !== 'object' || s === null) return false;
  const st = s as Partial<PolicyStatement>;
  return (
    (st.effect === 'Allow' || st.effect === 'Deny') &&
    isStringArray(st.actions) &&
    isStringArray(st.resources) &&
    Array.isArray(st.conditions)
  );
}

/** How a statement applies to (action, resource). */
function applicability(s: PolicyStatement, action: string, resource: string): Tri {
  const actionTri = s.notAction === true ? invert(anyMatch(s.actions, action, true)) : anyMatch(s.actions, action, true);
  // A statement with no Resource (trust policies) is "not applicable", never "any resource".
  const resourceTri =
    s.notResource === true
      ? invert(anyMatch(s.resources, resource, false))
      : s.resources.length === 0
        ? 'no-match'
        : anyMatch(s.resources, resource, false);
  return both(actionTri, resourceTri);
}

/**
 * Decision order:
 *  1. a matching unconditional Deny            -> deny
 *  2. no Allow that matches or may match        -> deny (implicit)
 *  3. a conditional or `maybe` Deny that may match -> unknown
 *  4. a matching unconditional Allow            -> allow
 *  5. otherwise (only conditional/`maybe` Allows) -> unknown
 *
 * Malformed input (non-array statements, non-string action/resource, unusable statement)
 * gives `unknown` and never throws.
 */
export function allows(statements: readonly PolicyStatement[], action: string, resource: string): AllowsResult {
  if (!Array.isArray(statements) || typeof action !== 'string' || typeof resource !== 'string') return 'unknown';

  let definiteDeny = false;
  let softDeny = false;
  let definiteAllow = false;
  let softAllow = false;

  for (const s of statements as unknown[]) {
    if (!isUsable(s)) return 'unknown';
    const applies = applicability(s, action, resource);
    if (applies === 'no-match') continue;
    const definite = applies === 'match' && s.conditions.length === 0;
    if (s.effect === 'Deny') {
      if (definite) definiteDeny = true;
      else softDeny = true;
    } else if (definite) {
      definiteAllow = true;
    } else {
      softAllow = true;
    }
  }

  if (definiteDeny) return 'deny';
  if (!definiteAllow && !softAllow) return 'deny';
  if (softDeny) return 'unknown';
  if (definiteAllow) return 'allow';
  return 'unknown';
}
