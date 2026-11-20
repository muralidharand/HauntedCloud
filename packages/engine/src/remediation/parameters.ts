/**
 * Parameters: the values a fix needs that the engine cannot know. One validator per kind
 * (values in .kiro/steering/remediation.md). Values are plain data: validated, never executed, and
 * checked by `isHclSafe` before they are written into HCL.
 *
 * No Node-only APIs.
 */
import type { ItemKind, Parameter, ParameterDecl, ParameterKind, ParameterValue } from './types';

/** `null` when the value is valid, else the rule it breaks (plain text for the UI). */
type Validator = (value: string, decl: ParameterDecl) => string | null;

/** Characters that could end an HCL string or start an interpolation. */
export function isHclSafe(value: string): boolean {
  return !/["\\`\n\r]/.test(value) && !value.includes('${') && !value.includes('%{');
}

const HCL_UNSAFE = 'must not contain a quote, a backslash, a backtick, a line break, "${" or "%{"';

// ---------------------------------------------------------------------------
// CIDR
// ---------------------------------------------------------------------------

function parseIPv4(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((n) => n >= 0 && n <= 255) ? nums : null;
}

function isIPv6(text: string): boolean {
  if (!/^[0-9a-fA-F:]+$/.test(text)) return false;
  const halves = text.split('::');
  if (halves.length > 2) return false;
  const groups = halves.flatMap((half) => (half === '' ? [] : half.split(':')));
  if (!groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return false;
  return halves.length === 2 ? groups.length <= 7 : groups.length === 8;
}

const validateCidr: Validator = (value, decl) => {
  const [address, prefixText, ...rest] = value.split('/');
  if (address === undefined || prefixText === undefined || rest.length > 0 || !/^\d{1,3}$/.test(prefixText)) return 'must be a CIDR such as 10.0.0.0/24';
  const prefix = Number(prefixText);
  const v4 = parseIPv4(address);
  if (v4 !== null) {
    if (decl.family === 6) return 'must be an IPv6 CIDR';
    if (prefix > 32) return 'an IPv4 prefix length is at most 32';
    if (prefix < 8) return 'must not be broader than a /8 (the world-open range is what the fix removes)';
    return null;
  }
  if (isIPv6(address)) {
    if (decl.family === 4) return 'must be an IPv4 CIDR';
    if (prefix > 128) return 'an IPv6 prefix length is at most 128';
    if (prefix < 32) return 'must not be broader than a /32 (the world-open range is what the fix removes)';
    return null;
  }
  return 'must be a CIDR such as 10.0.0.0/24';
};

// ---------------------------------------------------------------------------
// ARNs
// ---------------------------------------------------------------------------

const validateRoleArn: Validator = (value) =>
  /^arn:aws(-cn|-us-gov)?:iam::\d{12}:role\/[A-Za-z0-9+=,.@_/-]+$/.test(value) ? null : 'must be a role ARN such as arn:aws:iam::123456789012:role/name, with no wildcard';

const validateArn: Validator = (value) => {
  const parts = value.split(':');
  if (parts.length < 6 || parts[0] !== 'arn') return 'must be an ARN such as arn:aws:s3:::bucket-name';
  const [, partition, service, region, account] = parts as [string, string, string, string, string];
  const resource = parts.slice(5).join(':');
  if (!/^aws(-cn|-us-gov)?$/.test(partition)) return 'has an unknown partition';
  if (service === '' || /[*?]/.test(service)) return 'the service part must be named, without a wildcard';
  if (/[*?]/.test(region)) return 'the region part must not contain a wildcard';
  if (!(account === '' || /^\d{12}$/.test(account))) return 'the account part must be empty or 12 digits, without a wildcard';
  if (resource === '' || resource === '*' || resource === '/*') return 'the resource part must name something, not only a wildcard';
  const body = resource.endsWith('/*') ? resource.slice(0, -2) : resource;
  if (/[*?]/.test(body)) return 'a wildcard is allowed only as the last segment "/*" of the resource part';
  return null;
};

const ACTION_PATTERN = /^[a-z0-9-]+:[A-Za-z0-9*]+$/;
const validateAction: Validator = (value) => {
  if (value === '*' || !ACTION_PATTERN.test(value)) return 'must be an action name such as s3:GetObject, never a lone "*"';
  return null;
};

const ITEM_VALIDATORS: Record<ItemKind, Validator> = { arn: validateArn, 'role-arn': validateRoleArn, action: validateAction };

// ---------------------------------------------------------------------------
// Kinds
// ---------------------------------------------------------------------------

export const PARAMETER_KINDS: Record<ParameterKind, { validate: Validator }> = {
  cidr: { validate: validateCidr },
  arn: { validate: validateArn },
  'role-arn': { validate: validateRoleArn },
  repo: { validate: (v) => (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(v) ? null : 'must be <owner>/<name> with letters, digits, ".", "_" and "-", no wildcard') },
  branch: { validate: (v) => (/^[A-Za-z0-9._/-]+$/.test(v) ? null : 'must use only letters, digits, ".", "_", "/" and "-", no wildcard') },
  'string-list': { validate: () => null },
  'secret-name': {
    validate: (v) =>
      v.length >= 1 && v.length <= 512 && /^[A-Za-z0-9/_+=.@-]+$/.test(v) && !v.startsWith('/') && !v.endsWith('/') && !v.includes('//')
        ? null
        : 'must be a secret name: 1 to 512 letters, digits and "/_+=.@-", with no leading or trailing "/" and no "//"',
  },
  email: {
    validate: (v) =>
      v.length <= 254 && /^[^\s@"\\<>]+@[^\s@"\\<>]+\.[^\s@"\\<>]+$/.test(v) ? null : 'must be an email address such as name@example.com',
  },
  'account-id': { validate: (v) => (/^\d{12}$/.test(v) ? null : 'must be a 12-digit AWS account id') },
  region: { validate: (v) => (/^[a-z]{2}(-[a-z]+)+-[0-9]$/.test(v) ? null : 'must be an AWS Region code such as us-east-1') },
  's3-bucket-name': {
    validate: (v) =>
      /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(v) && !v.includes('..') && !/^\d+\.\d+\.\d+\.\d+$/.test(v)
        ? null
        : 'must be an S3 bucket name: 3 to 63 lowercase letters, digits, dots and hyphens, starting and ending with a letter or digit',
  },
};

/** `<UPPER_SNAKE>` form of a name (`office cidr` gives `<OFFICE_CIDR>`). */
export const placeholderOf = (name: string): string => `<${name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').toUpperCase()}>`;

/** Validate a typed or suggested value for a parameter. `null` when it is valid. */
export function validateValue(decl: ParameterDecl, value: ParameterValue | undefined): string | null {
  if (value === undefined || (Array.isArray(value) && value.length === 0) || value === '') return decl.required ? 'a value is required' : null;
  if (decl.kind === 'string-list') {
    if (!Array.isArray(value)) return 'must be a list';
    const itemKind = decl.itemKind ?? 'arn';
    for (const item of value) {
      if (!isHclSafe(item)) return `${JSON.stringify(item)} ${HCL_UNSAFE}`;
      const problem = ITEM_VALIDATORS[itemKind](item, decl);
      if (problem !== null) return `${item}: ${problem}`;
    }
    return null;
  }
  if (Array.isArray(value)) return 'must be a single value';
  if (!isHclSafe(value)) return `the value ${HCL_UNSAFE}`;
  return PARAMETER_KINDS[decl.kind].validate(value, decl);
}

/** The placeholder to show in place of a missing value (a list parameter shows one placeholder entry). */
export const placeholderValue = (decl: ParameterDecl): ParameterValue => (decl.kind === 'string-list' ? [decl.placeholder] : decl.placeholder);

export interface ResolvedParameters {
  /** Declarations with the value in use, `suggested`, and `error` filled in. */
  parameters: Parameter[];
  /** Value of each parameter for the generator: the value in use, or its placeholder when missing or invalid. */
  values: Record<string, ParameterValue>;
  /** True when every required parameter has a valid value. */
  complete: boolean;
}

export interface ParameterSpec extends ParameterDecl {
  suggestion?: { value: ParameterValue; note: string; hclRef?: string };
  choices?: ParameterValue[];
}

/**
 * Decide the value of every parameter: what the user typed, else the single suggestion, else none.
 * A typed value that fails validation keeps its error and is replaced by the placeholder.
 */
export function resolveParameters(specs: readonly ParameterSpec[], typed: Readonly<Record<string, ParameterValue>> | undefined): ResolvedParameters {
  const parameters: Parameter[] = [];
  const values: Record<string, ParameterValue> = {};
  let complete = true;
  for (const spec of specs) {
    const { suggestion, choices, ...decl } = spec;
    const userValue = typed?.[spec.name];
    const hasTyped = userValue !== undefined && !(Array.isArray(userValue) && userValue.length === 0) && userValue !== '';
    let value: ParameterValue | undefined = hasTyped ? userValue : suggestion?.value;
    const suggested = !hasTyped && suggestion !== undefined;
    let error: string | null = null;
    if (value !== undefined) {
      error = validateValue(decl, value);
      if (error !== null) value = undefined;
    } else if (decl.required) {
      error = null; // missing, not wrong: the UI shows the placeholder, no error text
    }
    const usable = value !== undefined && error === null;
    if (decl.required && !usable) complete = false;
    values[spec.name] = usable ? (value as ParameterValue) : placeholderValue(decl);
    const parameter: Parameter = { ...decl };
    if (usable) parameter.value = value as ParameterValue;
    if (usable && suggested) parameter.suggested = true;
    if (suggestion !== undefined) parameter.suggestion = suggestion;
    if (choices !== undefined && choices.length > 0) parameter.choices = choices;
    if (error !== null) parameter.error = error;
    parameters.push(parameter);
  }
  return { parameters, values, complete };
}
