/**
 * Trust policy evaluation: who may assume a role.
 * Rules: .kiro/steering/iac-parsing.md ("Trust policies").
 *
 * Trust statements are not identity-policy statements (they have a Principal and no Resource),
 * so they are evaluated here and not by `allows`. Like `allows`, nothing here reads the bundled
 * action list, and no condition is evaluated except the OIDC claims described below.
 *
 * Never throws on malformed input. No Node-only APIs.
 */
import { compareStrings } from '../../graph/ids';
import type { SourceRef } from '../../graph/model';
import { matchPattern, type Tri } from './match';
import type { PolicyCondition, PolicyPrincipal, PolicyStatement } from './types';

export type TrustResult = 'allow' | 'deny' | 'unknown';

export interface TrustPrincipal {
  /** AWS: a user/role ARN or account id. Service: "lambda.amazonaws.com". Federated: an OIDC/SAML provider ARN. */
  kind: 'AWS' | 'Service' | 'Federated';
  value: string;
}

export interface PublicAssume {
  /** True when anyone on the internet could satisfy the trust policy (see rules below). */
  exposed: boolean;
  /** `conditional` when a condition the engine cannot evaluate may restrict the exposure. */
  confidence: 'certain' | 'conditional';
  /** Human-readable description of the offending statement (no secrets). Empty when not exposed. */
  evidence: string;
  /** Where the offending statement was defined. */
  source?: SourceRef;
  /** Every trust statement that exposes the role (the best one is described by `evidence`); used to trace the edge to its attribute. */
  statements?: PolicyStatement[];
}

export interface TrustedService {
  service: string;
  confidence: 'certain' | 'conditional';
}

export const ASSUME_ACTIONS = ['sts:AssumeRole', 'sts:AssumeRoleWithWebIdentity', 'sts:AssumeRoleWithSAML'] as const;

const ASSUME_ROLE = 'sts:AssumeRole';
const ASSUME_WEB_IDENTITY = 'sts:AssumeRoleWithWebIdentity';
const IAM_ACCOUNT = /^arn:aws[a-z-]*:iam::(\d{12}):/;

/** A principal from an account nobody trusts by name: stands for "any AWS principal on the internet". */
const OUTSIDER: TrustPrincipal = { kind: 'AWS', value: 'arn:aws:iam::000000000000:role/outsider' };

// ---------------------------------------------------------------------------
// Matching helpers
// ---------------------------------------------------------------------------

const invert = (t: Tri): Tri => (t === 'match' ? 'no-match' : t === 'no-match' ? 'match' : 'maybe');

function both(a: Tri, b: Tri): Tri {
  if (a === 'no-match' || b === 'no-match') return 'no-match';
  return a === 'maybe' || b === 'maybe' ? 'maybe' : 'match';
}

function isUsable(s: unknown): s is PolicyStatement {
  if (typeof s !== 'object' || s === null) return false;
  const st = s as Partial<PolicyStatement>;
  return (
    (st.effect === 'Allow' || st.effect === 'Deny') &&
    Array.isArray(st.actions) &&
    st.actions.every((a) => typeof a === 'string') &&
    Array.isArray(st.conditions) &&
    (st.principals === undefined || (Array.isArray(st.principals) && st.principals.every((p) => p && Array.isArray(p.values))))
  );
}

/** Does the statement's Action cover `action`? (case-insensitive patterns, NotAction inverted) */
function actionTri(s: PolicyStatement, action: string): Tri {
  let result: Tri = 'no-match';
  for (const pattern of s.actions) {
    const m = matchPattern(pattern, action, true);
    if (m === 'match') {
      result = 'match';
      break;
    }
    if (m === 'maybe') result = 'maybe';
  }
  return s.notAction === true ? invert(result) : result;
}

/** The account id of an IAM ARN, if it has one. */
function accountOf(arn: string): string | undefined {
  return IAM_ACCOUNT.exec(arn)?.[1];
}

function entryMatches(entry: PolicyPrincipal, principal: TrustPrincipal): boolean {
  switch (entry.type) {
    case '*':
      // Principal "*" is {"AWS": "*"}: any AWS principal, never a service or an identity provider.
      return principal.kind === 'AWS';
    case 'AWS': {
      if (principal.kind !== 'AWS') return false;
      const account = accountOf(principal.value);
      return entry.values.some(
        (v) => v === '*' || v === principal.value || (account !== undefined && (v === account || (v.startsWith('arn:') && v.endsWith(':root') && accountOf(v) === account))),
      );
    }
    case 'Service':
      return principal.kind === 'Service' && entry.values.includes(principal.value);
    case 'Federated':
      return principal.kind === 'Federated' && entry.values.includes(principal.value);
    default:
      return false;
  }
}

/** Does the statement's Principal cover `principal`? A statement without Principal covers nobody. */
function principalTri(s: PolicyStatement, principal: TrustPrincipal): Tri {
  if (s.principals === undefined) return 'no-match';
  const listed = s.principals.some((e) => entryMatches(e, principal));
  if (s.notPrincipal === true) return listed ? 'no-match' : 'match';
  return listed ? 'match' : 'no-match';
}

function appliesTo(s: PolicyStatement, principal: TrustPrincipal, action: string): Tri {
  return both(actionTri(s, action), principalTri(s, principal));
}

// ---------------------------------------------------------------------------
// trustAdmits
// ---------------------------------------------------------------------------

interface Tally {
  definiteDeny: boolean;
  softDeny: boolean;
  definiteAllow: boolean;
  softAllow: boolean;
}

/** Classify every statement for (principal, action). `undefined` when a statement is unusable. */
function tally(statements: readonly unknown[], principal: TrustPrincipal, action: string): Tally | undefined {
  const t: Tally = { definiteDeny: false, softDeny: false, definiteAllow: false, softAllow: false };
  for (const s of statements) {
    if (!isUsable(s)) return undefined;
    const applies = appliesTo(s, principal, action);
    if (applies === 'no-match') continue;
    const definite = applies === 'match' && s.conditions.length === 0;
    if (s.effect === 'Deny') {
      if (definite) t.definiteDeny = true;
      else t.softDeny = true;
    } else if (definite) {
      t.definiteAllow = true;
    } else {
      t.softAllow = true;
    }
  }
  return t;
}

/**
 *  1. a matching unconditional Deny                -> deny
 *  2. no Allow that matches or may match           -> deny (implicit)
 *  3. a conditional or `maybe` Deny that may match -> unknown
 *  4. a matching unconditional Allow               -> allow
 *  5. otherwise (only conditional/`maybe` Allows)  -> unknown
 */
function decide(t: Tally): TrustResult {
  if (t.definiteDeny) return 'deny';
  if (!t.definiteAllow && !t.softAllow) return 'deny';
  if (t.softDeny) return 'unknown';
  if (t.definiteAllow) return 'allow';
  return 'unknown';
}

/**
 * Does the trust policy let `principal` assume the role? Any Condition makes a statement
 * conditional (only `publicAssume` understands OIDC claims).
 * `action` defaults to sts:AssumeRole (AWS, Service) or sts:AssumeRoleWithWebIdentity (Federated).
 */
export function trustAdmits(trust: readonly PolicyStatement[], principal: TrustPrincipal, action?: string): TrustResult {
  if (!Array.isArray(trust) || typeof principal !== 'object' || principal === null || typeof principal.value !== 'string') return 'unknown';
  const wanted = action ?? (principal.kind === 'Federated' ? ASSUME_WEB_IDENTITY : ASSUME_ROLE);
  if (typeof wanted !== 'string') return 'unknown';
  const t = tally(trust, principal, wanted);
  return t === undefined ? 'unknown' : decide(t);
}

// ---------------------------------------------------------------------------
// Service principals
// ---------------------------------------------------------------------------

/**
 * Service principals the role trusts (for example "lambda.amazonaws.com"), from Allow statements
 * that cover sts:AssumeRole. `conditional` when the statement has a Condition. Sorted by service.
 */
export function trustedServicePrincipals(trust: readonly PolicyStatement[]): TrustedService[] {
  if (!Array.isArray(trust)) return [];
  const found = new Map<string, 'certain' | 'conditional'>();
  for (const s of trust as unknown[]) {
    if (!isUsable(s) || s.effect !== 'Allow' || s.notPrincipal === true || s.principals === undefined) continue;
    const covers = actionTri(s, ASSUME_ROLE);
    if (covers === 'no-match') continue;
    const confidence = covers === 'match' && s.conditions.length === 0 ? 'certain' : 'conditional';
    for (const entry of s.principals) {
      if (entry.type !== 'Service') continue;
      for (const service of entry.values) {
        if (found.get(service) !== 'certain') found.set(service, confidence);
      }
    }
  }
  return [...found.entries()].sort((a, b) => compareStrings(a[0], b[0])).map(([service, confidence]) => ({ service, confidence }));
}

// ---------------------------------------------------------------------------
// Public exposure
// ---------------------------------------------------------------------------

function describe(s: PolicyStatement): string {
  const principals = (s.principals ?? []).map((p) => `${p.type}=${p.values.join(',')}`).join('; ');
  const conditions = s.conditions.map((c) => `${c.operator} ${c.key}=${c.values.join(',')}`).join('; ');
  return [
    `${s.effect} ${s.notAction ? 'NotAction ' : ''}${s.actions.join(',')}`,
    `${s.notPrincipal ? 'NotPrincipal' : 'Principal'} ${principals}`,
    conditions === '' ? 'no Condition' : `Condition ${conditions}`,
  ].join('; ');
}

/** A `sub` value whose owner part is a wildcard: it starts with a star, or is "<prefix>:" followed by a star (such as "repo:*"). */
function isWildcardOwner(value: string): boolean {
  return value.startsWith('*') || /^[^:*]+:\*/.test(value);
}

const LITERAL_STRING_OPERATORS = new Set(['StringEquals', 'StringEqualsIgnoreCase']);

interface Candidate {
  confidence: 'certain' | 'conditional';
  evidence: string;
  source: SourceRef;
  statement: PolicyStatement;
}

/**
 * OIDC exposure of one Allow statement: `undefined` when the `sub` claim restricts it.
 * `:aud` conditions are satisfiable by an attacker and ignored; other keys make it conditional.
 */
function oidcConditions(conditions: readonly PolicyCondition[]): { conditional: boolean } | undefined {
  const sub = conditions.filter((c) => c.key.endsWith(':sub'));
  let conditional = conditions.some((c) => !c.key.endsWith(':sub') && !c.key.endsWith(':aud'));
  for (const c of sub) {
    const operator = c.operator.replace(/IfExists$/, '');
    if (operator === 'StringLike') {
      if (!c.values.some(isWildcardOwner)) return undefined;
    } else if (LITERAL_STRING_OPERATORS.has(operator)) {
      // No wildcard semantics: "repo:*" is a literal that no real token carries.
      return undefined;
    } else {
      // Negations, ForAnyValue:/ForAllValues: and anything else cannot be evaluated.
      conditional = true;
    }
  }
  return { conditional };
}

/**
 * Can anyone on the internet assume this role?
 *
 *  - Any AWS principal: evaluated for an outsider principal from an account nobody trusts, with
 *    the same rules as `trustAdmits` (Principal "*", Allow + NotPrincipal, Deny, conditions).
 *    `allow` is exposed with `certain`, `unknown` is exposed with `conditional`, `deny` is not exposed.
 *  - A federated OIDC provider (ARN contains "oidc-provider/") for sts:AssumeRoleWithWebIdentity
 *    whose `:sub` claim is a wildcard owner or absent: exposed; `conditional` when other
 *    condition keys (not `:aud`) or unevaluable operators are present, or a conditional Deny
 *    names the provider. An unconditional Deny for the provider removes the exposure.
 */
export function publicAssume(trust: readonly PolicyStatement[]): PublicAssume {
  const none: PublicAssume = { exposed: false, confidence: 'certain', evidence: '' };
  if (!Array.isArray(trust)) return none;
  const usable = (trust as unknown[]).filter(isUsable);
  const candidates: Candidate[] = [];

  // Any AWS principal.
  const outsider = tally(usable, OUTSIDER, ASSUME_ROLE);
  const outsiderResult = outsider === undefined ? 'deny' : decide(outsider);
  if (outsiderResult !== 'deny') {
    const applicable = usable
      .filter((s) => s.effect === 'Allow' && appliesTo(s, OUTSIDER, ASSUME_ROLE) !== 'no-match')
      .map((s) => ({ s, definite: appliesTo(s, OUTSIDER, ASSUME_ROLE) === 'match' && s.conditions.length === 0 }))
      .sort((a, b) => Number(b.definite) - Number(a.definite) || compareStrings(describe(a.s), describe(b.s)));
    const first = applicable[0];
    if (first !== undefined) {
      candidates.push({
        confidence: outsiderResult === 'allow' ? 'certain' : 'conditional',
        evidence: describe(first.s),
        source: first.s.source,
        statement: first.s,
      });
    }
  }

  // OIDC federation.
  for (const s of usable) {
    if (s.effect !== 'Allow' || s.principals === undefined || s.notPrincipal === true) continue;
    const web = actionTri(s, ASSUME_WEB_IDENTITY);
    if (web === 'no-match') continue;
    const providers = s.principals.filter((p) => p.type === 'Federated').flatMap((p) => p.values.filter((v) => v.includes('oidc-provider/')));
    if (providers.length === 0) continue;
    const result = oidcConditions(s.conditions);
    if (result === undefined) continue;

    for (const provider of [...new Set(providers)].sort(compareStrings)) {
      const t = tally(usable, { kind: 'Federated', value: provider }, ASSUME_WEB_IDENTITY);
      if (t === undefined || t.definiteDeny) continue;
      candidates.push({
        confidence: !result.conditional && web === 'match' && !t.softDeny ? 'certain' : 'conditional',
        evidence: describe(s),
        source: s.source,
        statement: s,
      });
      break;
    }
  }

  if (candidates.length === 0) return none;
  candidates.sort(
    (a, b) => (a.confidence === b.confidence ? 0 : a.confidence === 'certain' ? -1 : 1) || compareStrings(a.evidence, b.evidence),
  );
  const best = candidates[0] as Candidate;
  const statements = [...new Set(candidates.map((c) => c.statement))];
  return { exposed: true, confidence: best.confidence, evidence: best.evidence, source: { file: best.source.file, line: best.source.line }, statements };
}
