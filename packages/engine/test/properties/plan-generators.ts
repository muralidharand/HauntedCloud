import fc from 'fast-check';
import { makePlan, type PlanResource } from '../parsers/plan-builder';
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
