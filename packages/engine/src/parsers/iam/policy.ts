/**
 * IAM policy documents <-> PolicyStatement[] (patterns kept as written, never expanded).
 * Never throws: malformed input becomes Diagnostics; only the malformed statement is dropped.
 * No Node-only APIs.
 */
import { compareStrings } from '../../graph/ids';
import type { SourceError } from '../../graph/resource';
import type { SourceRef } from '../../graph/model';
import { safeJsonParse } from '../limits';
import { isRedacted, isUnknown } from '../types';
import type { PolicyCondition, PolicyPrincipal, PolicyStatement } from './types';

export const MAX_STATEMENTS = 10_000;
const KNOWN_VERSIONS = new Set(['2012-10-17', '2008-10-17']);
const PRINCIPAL_TYPES = ['AWS', 'Federated', 'Service'] as const;

export interface ParsePolicyResult {
  statements: PolicyStatement[];
  errors: SourceError[];
  /** True when the document was an Unknown (or redacted) value and nothing was parsed. */
  unknownPolicy?: boolean;
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareStrings);
}

/** string -> [string]; non-empty array of strings -> itself; anything else -> null. */
function stringList(v: unknown): string[] | null {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string')) return v as string[];
  return null;
}

function scalarList(v: unknown): string[] | null {
  const one = (x: unknown): string | null =>
    typeof x === 'string' ? x : typeof x === 'number' || typeof x === 'boolean' ? String(x) : null;
  if (!Array.isArray(v)) {
    const s = one(v);
    return s === null ? null : [s];
  }
  if (v.length === 0) return null;
  const out: string[] = [];
  for (const x of v) {
    const s = one(x);
    if (s === null) return null;
    out.push(s);
  }
  return out;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parsePrincipals(v: unknown): PolicyPrincipal[] | string {
  if (v === '*') return [{ type: '*', values: ['*'] }];
  if (!isPlainObject(v)) return 'must be "*" or an object';
  const out: PolicyPrincipal[] = [];
  for (const key of Object.keys(v)) {
    if (!(PRINCIPAL_TYPES as readonly string[]).includes(key)) return `unsupported principal type "${key}"`;
    const list = stringList(v[key]);
    if (list === null) return `principal "${key}" must be a string or a non-empty array of strings`;
    out.push({ type: key as PolicyPrincipal['type'], values: sortedUnique(list) });
  }
  if (out.length === 0) return 'is empty';
  return out.sort((a, b) => compareStrings(a.type, b.type));
}

function parseConditions(v: unknown): PolicyCondition[] | string {
  if (!isPlainObject(v)) return 'must be an object';
  const out: PolicyCondition[] = [];
  for (const operator of Object.keys(v)) {
    const block = v[operator];
    if (!isPlainObject(block)) return `operator "${operator}" must map keys to values`;
    for (const key of Object.keys(block)) {
      const values = scalarList(block[key]);
      if (values === null) return `condition "${operator}" / "${key}" must be a scalar or a non-empty array of scalars`;
      out.push({ operator, key, values: sortedUnique(values) });
    }
  }
  return out.sort((a, b) => compareStrings(a.operator, b.operator) || compareStrings(a.key, b.key));
}

/** Parse one statement; returns a PolicyStatement or a reason string. */
function parseStatement(raw: unknown, source: SourceRef): PolicyStatement | string {
  if (!isPlainObject(raw)) return 'statement must be an object';

  const effect = raw.Effect;
  if (effect !== 'Allow' && effect !== 'Deny') return 'Effect must be "Allow" or "Deny"';

  if (raw.Sid !== undefined && typeof raw.Sid !== 'string') return 'Sid must be a string';

  if ('Action' in raw && 'NotAction' in raw) return 'has both Action and NotAction';
  if (!('Action' in raw) && !('NotAction' in raw)) return 'has neither Action nor NotAction';
  const notAction = 'NotAction' in raw;
  const actions = stringList(notAction ? raw.NotAction : raw.Action);
  if (actions === null) return `${notAction ? 'NotAction' : 'Action'} must be a string or a non-empty array of strings`;

  if ('Resource' in raw && 'NotResource' in raw) return 'has both Resource and NotResource';
  const notResource = 'NotResource' in raw;
  let resources: string[] = [];
  if ('Resource' in raw || notResource) {
    const list = stringList(notResource ? raw.NotResource : raw.Resource);
    if (list === null) return `${notResource ? 'NotResource' : 'Resource'} must be a string or a non-empty array of strings`;
    resources = list;
  }

  if ('Principal' in raw && 'NotPrincipal' in raw) return 'has both Principal and NotPrincipal';
  const notPrincipal = 'NotPrincipal' in raw;
  let principals: PolicyPrincipal[] | undefined;
  if ('Principal' in raw || notPrincipal) {
    const parsed = parsePrincipals(notPrincipal ? raw.NotPrincipal : raw.Principal);
    if (typeof parsed === 'string') return `${notPrincipal ? 'NotPrincipal' : 'Principal'} ${parsed}`;
    principals = parsed;
  }

  let conditions: PolicyCondition[] = [];
  if ('Condition' in raw) {
    const parsed = parseConditions(raw.Condition);
    if (typeof parsed === 'string') return `Condition ${parsed}`;
    conditions = parsed;
  }

  const statement: PolicyStatement = {
    effect,
    actions: sortedUnique(actions),
    notAction,
    resources: sortedUnique(resources),
    notResource,
    notPrincipal,
    conditions,
    source: { file: source.file, line: source.line },
  };
  if (typeof raw.Sid === 'string') statement.sid = raw.Sid;
  if (principals !== undefined) statement.principals = principals;
  return statement;
}

/**
 * Parse a policy document given as an object, a JSON string, or a URL-encoded JSON string
 * (as returned by `aws iam get-account-authorization-details`).
 */
export function parsePolicyDocument(doc: unknown, source: SourceRef, sourceId = 'policy', attribute?: string): ParsePolicyResult {
  const errors: SourceError[] = [];
  const report = (message: string, severity: 'error' | 'warning' = 'error'): void => {
    errors.push({ source: sourceId, message, file: source.file, line: source.line, severity });
  };
  const fail = (message: string): ParsePolicyResult => {
    report(message);
    return { statements: [], errors };
  };

  if (isUnknown(doc) || isRedacted(doc)) {
    report('policy is not known at plan time; no statements were derived', 'warning');
    return { statements: [], errors, unknownPolicy: true };
  }

  let input: unknown = doc;
  if (typeof input === 'string') {
    let text = input.trim();
    if (/^%7B/i.test(text)) {
      try {
        text = decodeURIComponent(text);
      } catch {
        return fail('policy document is not valid URL-encoded JSON');
      }
    }
    input = text;
  }
  const parsed = safeJsonParse(input);
  if (!parsed.ok) return fail(`policy document: ${parsed.message}`);

  const document = parsed.value;
  if (!isPlainObject(document)) return fail('policy document must be a JSON object');

  const version = document.Version;
  if (version !== undefined && (typeof version !== 'string' || !KNOWN_VERSIONS.has(version))) {
    report(`policy Version ${JSON.stringify(version)} is not 2012-10-17 or 2008-10-17`, 'warning');
  }

  const rawStatements = document.Statement;
  if (rawStatements === undefined) return fail('policy document has no Statement');
  const list = Array.isArray(rawStatements) ? rawStatements : [rawStatements];
  if (list.length > MAX_STATEMENTS) {
    return fail(`policy has ${list.length} statements, above the limit of ${MAX_STATEMENTS}`);
  }

  const statements: PolicyStatement[] = [];
  list.forEach((item, index) => {
    const label = isPlainObject(item) && typeof item.Sid === 'string' ? `"${item.Sid}"` : `#${index}`;
    const result = parseStatement(item, source);
    if (typeof result === 'string') report(`statement ${label} dropped: ${result}`);
    else statements.push(attribute === undefined ? result : { ...result, origin: { attribute, index } });
  });
  return { statements, errors };
}

function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

/** The inverse of `parsePolicyDocument`: a valid IAM policy document (patterns, NOT forms, conditions, principals preserved). */
export function serializePolicy(statements: readonly PolicyStatement[]): {
  Version: '2012-10-17';
  Statement: Array<Record<string, unknown>>;
} {
  const out = statements.map((s) => {
    const o: Record<string, unknown> = {};
    if (s.sid !== undefined) o.Sid = s.sid;
    o.Effect = s.effect;
    o[s.notAction ? 'NotAction' : 'Action'] = [...s.actions];
    if (s.resources.length > 0 || s.notResource) o[s.notResource ? 'NotResource' : 'Resource'] = [...s.resources];
    if (s.principals !== undefined) {
      const only = s.principals.length === 1 ? s.principals[0] : undefined;
      if (only !== undefined && only.type === '*') {
        o[s.notPrincipal ? 'NotPrincipal' : 'Principal'] = '*';
      } else {
        const p: Record<string, string[]> = {};
        for (const entry of s.principals) p[entry.type] = [...entry.values];
        o[s.notPrincipal ? 'NotPrincipal' : 'Principal'] = p;
      }
    }
    if (s.conditions.length > 0) {
      // Operators and keys come from input: define own properties so a key such as "__proto__" stays data.
      const c: Record<string, Record<string, string[]>> = {};
      for (const cond of s.conditions) {
        if (!Object.prototype.hasOwnProperty.call(c, cond.operator)) setOwn(c, cond.operator, {});
        setOwn(c[cond.operator] as Record<string, string[]>, cond.key, [...cond.values]);
      }
      o.Condition = c;
    }
    return o;
  });
  return { Version: '2012-10-17', Statement: out };
}
