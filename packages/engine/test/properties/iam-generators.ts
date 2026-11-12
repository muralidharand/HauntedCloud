import fc from 'fast-check';
import type { PolicyStatement } from '../../src/index';

export const NUM_RUNS = 100;

const ALNUM = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'];
export const arbWord = (minLength: number, maxLength: number): fc.Arbitrary<string> =>
  fc.array(fc.constantFrom(...ALNUM), { minLength, maxLength }).map((a) => a.join(''));

/** Services used by generators. Never includes "zz-never", which fillers use to build statements that cannot apply. */
const SERVICES = ['s3', 'S3', 'iam', 'Iam', 'ec2', 'lambda', 'sts', 'kms', 'weird', 'newservice'];

/** Concrete actions, ASCII, including services that are in no action list. */
export const arbAction: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...SERVICES), arbWord(1, 12))
  .map(([service, name]) => `${service}:${name}`);

/** Concrete resources: S3 and IAM ARNs, or "*". */
export const arbResource: fc.Arbitrary<string> = fc.oneof(
  arbWord(1, 10).map((b) => `arn:aws:s3:::${b}`),
  fc.tuple(arbWord(1, 10), arbWord(1, 10)).map(([b, k]) => `arn:aws:s3:::${b}/${k}`),
  arbWord(1, 10).map((r) => `arn:aws:iam::123456789012:role/${r}`),
  fc.constant('*'),
);

/** Any text at all, to prove `Action: "*"` / `Resource: "*"` match everything. */
export const arbAnyText: fc.Arbitrary<string> = fc.oneof(fc.string({ unit: 'binary', maxLength: 30 }), arbAction, arbResource);

/** A pattern that matches `text`: keep, `?`, `*` in place of the character, or `*` inserted before it. */
export function arbMatchingPattern(text: string, fold: boolean): fc.Arbitrary<string> {
  if (text.length === 0) return fc.constantFrom('', '*');
  return fc
    .array(fc.integer({ min: 0, max: fold ? 4 : 3 }), { minLength: text.length, maxLength: text.length })
    .map((ops) => {
      let out = '';
      for (let i = 0; i < text.length; i++) {
        const ch = text[i] as string;
        switch (ops[i]) {
          case 1:
            out += '?';
            break;
          case 2:
            out += '*';
            break;
          case 3:
            out += `*${ch}`;
            break;
          case 4:
            out += ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase();
            break;
          default:
            out += ch;
        }
      }
      return out;
    });
}

const SOURCE = { file: 'p.json', line: 0 } as const;

const arbConditions = fc.oneof(
  { weight: 3, arbitrary: fc.constant([] as PolicyStatement['conditions']) },
  {
    weight: 1,
    arbitrary: fc.constant([{ operator: 'StringEquals', key: 'aws:username', values: ['alice'] }] as PolicyStatement['conditions']),
  },
);

const arbActionPattern = fc.oneof(
  arbAction,
  fc.constant('*'),
  arbAction.map((a) => `${a.split(':')[0]}:*`),
  arbAction.map((a) => `${a.split(':')[0]}:${a.split(':')[1]?.slice(0, 2)}*`),
);
const arbResourcePattern = fc.oneof(arbResource, fc.constant('arn:aws:s3:::*'), fc.constant('*'));

/** A statement with unrelated random patterns. */
export const arbStatement: fc.Arbitrary<PolicyStatement> = fc.record({
  effect: fc.constantFrom('Allow' as const, 'Deny' as const),
  actions: fc.array(arbActionPattern, { minLength: 1, maxLength: 3 }),
  notAction: fc.boolean(),
  resources: fc.array(arbResourcePattern, { maxLength: 3 }),
  notResource: fc.boolean(),
  notPrincipal: fc.constant(false),
  conditions: arbConditions,
  source: fc.constant({ ...SOURCE }),
});

/** A statement whose patterns match (action, resource), optionally conditional, any effect. */
export function arbMatchingStatement(
  action: string,
  resource: string,
  options: { effect?: 'Allow' | 'Deny'; conditional?: boolean } = {},
): fc.Arbitrary<PolicyStatement> {
  return fc
    .tuple(arbMatchingPattern(action, true), arbMatchingPattern(resource, false), fc.constantFrom('Allow' as const, 'Deny' as const))
    .map(([actionPattern, resourcePattern, effect]) => ({
      effect: options.effect ?? effect,
      actions: [actionPattern],
      notAction: false,
      resources: [resourcePattern],
      notResource: false,
      notPrincipal: false,
      conditions: options.conditional === true ? [{ operator: 'StringEquals', key: 'aws:username', values: ['alice'] }] : [],
      source: { ...SOURCE },
    }));
}

/** A statement that can never apply to a generated action (service "zz-never"). */
export const FILLER_NEVER: PolicyStatement = {
  effect: 'Allow',
  actions: ['zz-never:*'],
  notAction: false,
  resources: ['*'],
  notResource: false,
  notPrincipal: false,
  conditions: [],
  source: { ...SOURCE },
};

/** Either random or tailored to (action, resource). */
export function arbStatementFor(action: string, resource: string): fc.Arbitrary<PolicyStatement> {
  return fc.oneof(arbStatement, arbMatchingStatement(action, resource));
}

/** An Allow-everything statement. */
export const ALLOW_ALL: PolicyStatement = {
  effect: 'Allow',
  actions: ['*'],
  notAction: false,
  resources: ['*'],
  notResource: false,
  notPrincipal: false,
  conditions: [],
  source: { ...SOURCE },
};

export function rank(result: 'allow' | 'deny' | 'unknown'): number {
  return result === 'deny' ? 0 : result === 'unknown' ? 1 : 2;
}

/** A list and a full permutation of it (every element exactly once). */
export function arbListAndPermutation<T>(item: fc.Arbitrary<T>, maxLength = 6): fc.Arbitrary<[T[], T[]]> {
  return fc
    .array(item, { maxLength })
    .chain((list) =>
      fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length, maxLength: list.length })),
    );
}

// ---------------------------------------------------------------------------
// Raw policy documents (the JSON an AWS user writes), in every legal shape
// ---------------------------------------------------------------------------

const oneOrMany = (item: fc.Arbitrary<string>): fc.Arbitrary<string | string[]> =>
  fc.oneof(item, fc.array(item, { minLength: 1, maxLength: 3 }));

const arbPrincipal = fc.oneof(
  fc.constant('*' as unknown),
  fc.record({ AWS: oneOrMany(arbWord(3, 12).map((x) => `arn:aws:iam::123456789012:role/${x}`)) }, { requiredKeys: ['AWS'] }),
  fc.record({ Service: oneOrMany(fc.constantFrom('lambda.amazonaws.com', 'ec2.amazonaws.com')) }),
  fc.record(
    {
      AWS: oneOrMany(fc.constant('*')),
      Federated: oneOrMany(fc.constant('arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com')),
    },
    { requiredKeys: ['AWS', 'Federated'] },
  ),
);

const arbRawConditions = fc.dictionary(
  fc.constantFrom('StringEquals', 'StringLike', 'Bool', 'ForAnyValue:StringLike', 'IpAddress'),
  fc.dictionary(
    fc.constantFrom('aws:username', 'aws:SourceIp', 'sts:ExternalId', 'token.actions.githubusercontent.com:sub'),
    fc.oneof(arbWord(1, 8), fc.integer({ min: 0, max: 99 }), fc.boolean(), fc.array(arbWord(1, 8), { minLength: 1, maxLength: 3 })),
    { minKeys: 1, maxKeys: 2 },
  ),
  { minKeys: 1, maxKeys: 2 },
);

export const arbRawStatement: fc.Arbitrary<Record<string, unknown>> = fc
  .record(
    {
      Sid: arbWord(1, 8),
      Effect: fc.constantFrom('Allow', 'Deny'),
      actionKind: fc.constantFrom('Action', 'NotAction'),
      actionValue: oneOrMany(arbActionPattern),
      resourceKind: fc.constantFrom('Resource', 'NotResource'),
      resourceValue: oneOrMany(arbResourcePattern),
      principalKind: fc.constantFrom('Principal', 'NotPrincipal'),
      principalValue: arbPrincipal,
      Condition: arbRawConditions,
    },
    { requiredKeys: ['Effect', 'actionKind', 'actionValue'] },
  )
  .map((r) => {
    const out: Record<string, unknown> = {};
    if (r.Sid !== undefined) out.Sid = r.Sid;
    out.Effect = r.Effect;
    out[r.actionKind as string] = r.actionValue;
    if (r.resourceKind !== undefined && r.resourceValue !== undefined) out[r.resourceKind] = r.resourceValue;
    if (r.principalKind !== undefined && r.principalValue !== undefined) out[r.principalKind] = r.principalValue;
    if (r.Condition !== undefined) out.Condition = r.Condition;
    return out;
  });

export const arbRawPolicy: fc.Arbitrary<Record<string, unknown>> = fc
  .record(
    {
      Version: fc.constantFrom('2012-10-17', '2008-10-17'),
      Statement: fc.oneof(arbRawStatement, fc.array(arbRawStatement, { minLength: 1, maxLength: 5 })),
    },
    { requiredKeys: ['Statement'] },
  )
  .map((d) => d as Record<string, unknown>);
