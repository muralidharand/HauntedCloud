import fc from 'fast-check';
import { makePlan, type PlanResource } from '../parsers/plan-builder';
import { proposeDecoys } from '../../src/decoys/propose';
import type { DecoySuggestion } from '../../src/decoys/suggestion-types';
import type { RawResource, RawValue } from '../../src/parsers/types';
import type { RemediationContext } from '../../src/remediation';
import { contextFromRaw, loadHouse } from '../remediation/helpers';
import { arbRawPolicy } from './iam-generators';

/** A marker that must never reach any parser output: it is only ever placed in values flagged sensitive. */
export const SECRET_PREFIX = 'EXAMPLE-SECRET-';

export const RESOURCE_TYPES = [
  'aws_iam_role',
  'aws_iam_role_policy',
  'aws_iam_instance_profile',
  'aws_iam_openid_connect_provider',
  'aws_instance',
  'aws_lambda_function',
  'aws_lambda_function_url',
  'aws_s3_bucket',
  'aws_db_instance',
  'aws_dynamodb_table',
  'aws_secretsmanager_secret',
  'aws_secretsmanager_secret_version',
  'aws_security_group',
  'aws_lb',
  'aws_lb_listener',
  'aws_lb_target_group',
  'aws_ecs_service',
  'aws_ecs_task_definition',
  'aws_api_gateway_rest_api',
  'aws_api_gateway_method',
  'aws_api_gateway_integration',
  'aws_bedrockagent_agent',
  'aws_cloudtrail',
  'aws_vpc',
  'aws_subnet',
  'aws_sqs_queue',
] as const;

/** Attribute names the mapper and linker read, plus a few noise names. */
export const ATTRIBUTES = [
  'name',
  'bucket',
  'function_name',
  'identifier',
  'agent_name',
  'tags',
  'role',
  'policy',
  'assume_role_policy',
  'iam_instance_profile',
  'vpc_security_group_ids',
  'security_groups',
  'ingress',
  'internal',
  'associate_public_ip_address',
  'metadata_options',
  'authorization',
  'authorization_type',
  'authorizer_id',
  'uri',
  'rest_api_id',
  'load_balancer_arn',
  'default_action',
  'load_balancer',
  'network_configuration',
  'task_definition',
  'task_role_arn',
  'agent_resource_role_arn',
  'password',
  'secret_id',
  'secret_string',
  'iam_database_authentication_enabled',
  'manage_master_user_password',
  'publicly_accessible',
  'storage_encrypted',
  'acl',
  'arn',
  'noise',
] as const;

const arbWord = fc.stringMatching(/^[a-z][a-z0-9_-]{0,8}$/);

const arbIngress = fc.array(
  fc.record({
    cidr_blocks: fc.array(fc.constantFrom('0.0.0.0/0', '10.0.0.0/8', '192.168.0.0/16'), { maxLength: 2 }),
    ipv6_cidr_blocks: fc.array(fc.constantFrom('::/0', 'fd00::/8'), { maxLength: 1 }),
    from_port: fc.integer({ min: 0, max: 65535 }),
    to_port: fc.integer({ min: 0, max: 65535 }),
    protocol: fc.constantFrom('tcp', 'udp', '-1'),
  }),
  { maxLength: 3 },
);

/** Any JSON-ish value an attribute might hold in a plan. */
const arbAttributeValue: fc.Arbitrary<unknown> = fc.oneof(
  arbWord,
  fc.integer({ min: -5, max: 100 }),
  fc.boolean(),
  fc.constant(null),
  fc.constantFrom('NONE', 'AWS_IAM', 'optional', 'required', 'public-read', 'private'),
  arbRawPolicy.map((p) => JSON.stringify(p)),
  fc.string({ maxLength: 20 }),
  fc.array(arbWord, { maxLength: 3 }),
  fc.dictionary(arbWord, arbWord, { maxKeys: 3 }),
  arbIngress,
  fc.array(fc.record({ http_tokens: fc.constantFrom('optional', 'required') }), { maxLength: 1 }),
);

export interface GeneratedPlanResource extends PlanResource {
  type: string;
}

/** One resource of a plan whose resources have the given types (so references can point at real addresses). */
function arbResource(types: readonly string[], index: number): fc.Arbitrary<GeneratedPlanResource> {
  const addresses = types.map((t, i) => `${t}.r${i}`);
  const arbReference = fc.oneof(
    fc.constantFrom(...(addresses.length > 0 ? addresses : ['aws_s3_bucket.none'])).chain((a) => fc.constantFrom(a, `${a}.arn`, `${a}.id`, `${a}.name`)),
    fc.constantFrom('var.x', 'data.aws_x.y.id', 'module.m.out', 'local.l', 'each.key', 'aws_missing.nope.arn'),
  );
  return fc
    .record({
      values: fc.dictionary(fc.constantFrom(...ATTRIBUTES), arbAttributeValue, { maxKeys: 8 }),
      unknownKeys: fc.uniqueArray(fc.constantFrom(...ATTRIBUTES), { maxLength: 4 }),
      sensitiveKeys: fc.uniqueArray(fc.constantFrom(...ATTRIBUTES), { maxLength: 3 }),
      expressions: fc.dictionary(fc.constantFrom(...ATTRIBUTES), fc.array(arbReference, { minLength: 1, maxLength: 3 }), { maxKeys: 5 }),
      actions: fc.constantFrom<string[]>(['create'], ['create'], ['update'], ['delete']),
    })
    .map(({ values, unknownKeys, sensitiveKeys, expressions, actions }) => {
      const after_unknown: Record<string, boolean> = {};
      for (const k of unknownKeys) after_unknown[k] = true;
      const sensitive_values: Record<string, boolean> = {};
      const planted: Record<string, unknown> = { ...values };
      sensitiveKeys.forEach((k, n) => {
        sensitive_values[k] = true;
        planted[k] = `${SECRET_PREFIX}${index}-${n}`; // a secret in a value flagged sensitive
      });
      const exprs: Record<string, unknown> = {};
      for (const [k, refs] of Object.entries(expressions)) exprs[k] = { references: refs };
      return {
        address: `${types[index]}.r${index}`,
        type: types[index] as string,
        values: planted,
        after_unknown,
        sensitive_values,
        expressions: exprs,
        actions,
      };
    });
}

/** Resources of a random plan (unique addresses, references to real addresses and to junk). */
export const arbPlanResources: fc.Arbitrary<GeneratedPlanResource[]> = fc
  .array(fc.constantFrom(...RESOURCE_TYPES), { maxLength: 14 })
  .chain((types) => (types.length === 0 ? fc.constant([] as GeneratedPlanResource[]) : fc.tuple(...types.map((_, i) => arbResource(types, i)))));

export const arbPlan: fc.Arbitrary<Record<string, unknown>> = arbPlanResources.map((r) => makePlan(r));

/** A full permutation of a list. */
export function arbPermutationOf<T>(list: readonly T[]): fc.Arbitrary<T[]> {
  return fc.shuffledSubarray([...list], { minLength: list.length, maxLength: list.length });
}

/** A text mutation of a valid document: truncate, replace a character, or delete a key. */
export function arbMutated(doc: unknown): fc.Arbitrary<string> {
  const text = JSON.stringify(doc);
  return fc.tuple(fc.nat(text.length * 2), fc.nat(1000), fc.constantFrom('truncate', 'corrupt', 'swap', 'delete-key', 'duplicate-key')).map(([a, b, kind]) => {
    if (text.length === 0) return text;
    if (kind === 'truncate') return text.slice(0, a % (text.length + 1));
    const i = a % text.length;
    if (kind === 'corrupt') return text.slice(0, i) + String.fromCharCode(33 + (b % 90)) + text.slice(i + 1);
    if (kind === 'swap') {
      const j = b % text.length;
      const chars = [...text];
      [chars[i], chars[j]] = [chars[j] as string, chars[i] as string];
      return chars.join('');
    }
    // Structural edits on the parsed document.
    const copy = JSON.parse(text) as unknown;
    const walk = (value: unknown, depth: number): boolean => {
      if (typeof value !== 'object' || value === null) return false;
      const keys = Object.keys(value);
      if (keys.length === 0) return false;
      const key = keys[(a + depth) % keys.length] as string;
      if (depth >= b % 4 || typeof (value as Record<string, unknown>)[key] !== 'object') {
        if (kind === 'delete-key') delete (value as Record<string, unknown>)[key];
        else (value as Record<string, unknown>)[`${key}`] = (value as Record<string, unknown>)[keys[0] as string];
        return true;
      }
      return walk((value as Record<string, unknown>)[key], depth + 1);
    };
    walk(copy, 0);
    return JSON.stringify(copy);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Decoy cases (lantern-traps, properties 23 to 28). Cases are hand-written variations of the three haunted houses'
// raw resources (the houses are the only plans that carry real routes); nothing here is an engine output.
// ---------------------------------------------------------------------------------------------------------------

export const TRAIL_VARIANTS = ['keep', 'none', 'disabled', 'organization', 'multi-region', 'other-region', 'read-only', 'write-only', 'all', 'classic-data-only', 'advanced-data-only', 'advanced-management'] as const;
export type TrailVariant = (typeof TRAIL_VARIANTS)[number];
export const NAME_CHOICES = ['suggested', 'collide', 'prefix', 'fresh', 'sensitive'] as const;
export type NameChoice = (typeof NAME_CHOICES)[number];

export interface DecoyCaseSpec {
  house: 'manor' | 'asylum' | 'possessed-lab';
  trail: TrailVariant;
  /** Give the identity that holds the decoy an admin-equivalent policy (the decoy is then already readable). */
  holderAdmin: boolean;
  name: NameChoice;
  freshName: string;
  extraSecrets: string[];
  /** Add resources that carry the decoy tag but do not have the decoy shape. */
  taggedImpostors: boolean;
  stepIndex: number;
  alertEmail: boolean;
}

const arbSegment = fc.stringMatching(/^[a-z][a-z0-9]{1,6}$/);
export const arbDecoyCaseSpec: fc.Arbitrary<DecoyCaseSpec> = fc.record({
  house: fc.constantFrom('manor', 'asylum', 'possessed-lab', 'possessed-lab', 'possessed-lab'),
  trail: fc.constantFrom(...TRAIL_VARIANTS),
  holderAdmin: fc.boolean(),
  name: fc.constantFrom(...NAME_CHOICES),
  freshName: fc.tuple(arbSegment, arbSegment).map(([a, b]) => `${a}/${b}-backup`),
  extraSecrets: fc.oneof(
    fc.array(fc.tuple(arbSegment, arbSegment).map(([a, b]) => `${a}/${b}`), { maxLength: 3 }),
    fc.array(arbSegment.map((s) => `team/ops/${s}`), { maxLength: 3 }),
  ),
  taggedImpostors: fc.boolean(),
  stepIndex: fc.nat(20),
  alertEmail: fc.boolean(),
});

const SRC = { file: 'decoy-property.tf', line: 0 };
const DECOY_TAG: Record<string, RawValue> = { 'hauntedcloud:decoy': 'true' };
const rawResource = (address: string, attributes: Record<string, RawValue>, refs: Record<string, string[]> = {}): RawResource => ({
  address,
  awsType: address.split('.')[0] as string,
  attributes,
  refs,
  source: SRC,
  providerRegion: 'us-east-1',
});

const trailAttributes = (variant: TrailVariant): Record<string, RawValue> | undefined => {
  const selector = (readWrite: string, management: boolean): Record<string, RawValue> => ({ event_selector: [{ read_write_type: readWrite, include_management_events: management }] });
  switch (variant) {
    case 'keep':
    case 'none':
      return undefined;
    case 'disabled':
      return { enable_logging: false };
    case 'organization':
      return { is_organization_trail: true };
    case 'multi-region':
      return { is_multi_region_trail: true };
    case 'other-region':
      return { region: 'eu-west-1' };
    case 'read-only':
      return selector('ReadOnly', true);
    case 'write-only':
      return selector('WriteOnly', true);
    case 'all':
      return selector('All', true);
    case 'classic-data-only':
      return selector('All', false);
    case 'advanced-data-only':
      return { advanced_event_selector: [{ field_selector: [{ field: 'eventCategory', equals: ['Data'] }, { field: 'resources.type', equals: ['AWS::S3::Object'] }] }] };
    case 'advanced-management':
      return { advanced_event_selector: [{ field_selector: [{ field: 'eventCategory', equals: ['Management'] }] }] };
  }
};

/** The raw resources of a case (house, trail variant, extra secrets, impostors). The holder policy is added later. */
function caseRaws(spec: DecoyCaseSpec): { raws: RawResource[]; loaded: ReturnType<typeof loadHouse> } {
  const loaded = loadHouse(spec.house);
  let raws = loaded.raw.map((r) => structuredClone(r));
  if (spec.trail === 'none') raws = raws.filter((r) => r.awsType !== 'aws_cloudtrail');
  const attrs = trailAttributes(spec.trail);
  if (attrs !== undefined) {
    raws = raws.map((r) => {
      if (r.awsType !== 'aws_cloudtrail') return r;
      const merged = { ...r.attributes, ...attrs };
      // A selector variant replaces the selectors of the plan's trail.
      if ('advanced_event_selector' in attrs) delete merged['event_selector'];
      if ('event_selector' in attrs) delete merged['advanced_event_selector'];
      return { ...r, attributes: merged };
    });
  }
  spec.extraSecrets.forEach((name, i) => raws.push(rawResource(`aws_secretsmanager_secret.extra_${i}`, { name, tags: {} })));
  if (spec.taggedImpostors) {
    // Tagged, but a literal secret value (not from the random password data source) and a bucket with an object.
    raws.push(rawResource('aws_secretsmanager_secret.impostor', { name: 'impostor/secret', tags: DECOY_TAG }));
    raws.push(rawResource('aws_secretsmanager_secret_version.impostor', { secret_string: { redacted: true } }, { secret_id: ['aws_secretsmanager_secret.impostor'] }));
    raws.push(rawResource('aws_s3_bucket.impostor_bucket', { bucket: 'impostor-bucket-example', tags: DECOY_TAG }));
    raws.push(rawResource('aws_s3_object.impostor_object', { key: 'x' }, { bucket: ['aws_s3_bucket.impostor_bucket'] }));
  }
  return { raws, loaded };
}

export interface DecoyCase {
  spec: DecoyCaseSpec;
  ctx: RemediationContext;
  /** `from|to` of a choke point step of the case, or a step on no path when the graph has none. */
  step: string;
  /** Typed values by parameter name, applied to the one proposal. */
  typed: Record<string, string>;
}

const stepsOf = (ctx: RemediationContext): string[] => [...new Set(ctx.scan.chokePoints.edges.map((e) => `${e.from}|${e.to}`))];

export function buildDecoyCase(spec: DecoyCaseSpec): DecoyCase {
  const { raws, loaded } = caseRaws(spec);
  let ctx = contextFromRaw(raws, loaded, loaded.requiredAccess, loaded.tf);
  const steps = stepsOf(ctx);
  const step = steps.length === 0 ? 'internet|data:none.none' : (steps[spec.stepIndex % steps.length] as string);
  if (spec.holderAdmin) {
    const holder = proposeDecoys(ctx, step)[0]?.holder;
    if (holder !== undefined && holder !== null) {
      const role = holder.slice(holder.indexOf(':') + 1);
      const admin = rawResource(`aws_iam_role_policy.holder_admin`, { name: 'holder-admin', policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] }) }, { role: [role] });
      ctx = contextFromRaw([...raws, admin], loaded, loaded.requiredAccess, loaded.tf);
    }
  }
  const typed: Record<string, string> = {};
  const existing = ctx.raw.filter((r) => r.awsType === 'aws_secretsmanager_secret').map((r) => String(r.attributes['name'] ?? ''));
  if (spec.name === 'collide' && existing[0] !== undefined) typed['name'] = existing[0];
  if (spec.name === 'prefix' && existing[0] !== undefined) typed['name'] = existing[0].slice(0, Math.max(1, existing[0].length - 2));
  if (spec.name === 'fresh') typed['name'] = spec.freshName;
  // A name and tags that would make a normal secret or bucket sensitive (pii, customer, secret, prod).
  if (spec.name === 'sensitive') typed['name'] = 'customer/pii/prod-secret-backup';
  if (spec.alertEmail) typed['alertEmail'] = 'soc@example.com';
  return { spec, ctx, step, typed };
}

/** The suggestion for the case's step, with the typed values and every missing required value supplied. */
export function settleDecoy(c: DecoyCase): DecoySuggestion {
  const first = proposeDecoys(c.ctx, c.step)[0] as DecoySuggestion;
  const proposal = first.plan.proposals[0];
  if (proposal === undefined) return first;
  const typed: Record<string, string> = { ...c.typed };
  const missing = (n: string): boolean => proposal.parameters.some((p) => p.name === n && p.value === undefined);
  if (missing('s3_bucket_name')) typed['s3_bucket_name'] = 'example-decoy-trail-logs';
  if (missing('accountId')) typed['accountId'] = '123456789012';
  if (missing('region')) typed['region'] = 'us-east-1';
  return proposeDecoys(c.ctx, c.step, { [proposal.id]: typed })[0] as DecoySuggestion;
}