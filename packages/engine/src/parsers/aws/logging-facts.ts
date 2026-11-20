/**
 * Detection facts for the mapper (.kiro/steering/detection-coverage.md, "Reading the plan"):
 * logging configuration (CloudTrail, flow logs, GuardDuty, Bedrock invocation logging, API stages),
 * the stated region and the network placement of a node. Facts only: no verdicts, no edges, no
 * findings. A value that is not stated is absent; an Unknown or unreadable value is `'unknown'`
 * (with one warning per resource when it could not be read at all).
 *
 * No Node-only APIs.
 */
import type {
  CloudTrailFactsSchema,
  DataSelector,
  LoggingFacts,
  ReadWrite,
  ResourceFacts,
  Tri,
} from '../../detection/facts-types';
import type { z } from 'zod';
import { compareStrings } from '../../graph/ids';
import { isRedacted, isUnknown, refsAt, refsUnder, valueAt, type RawResource, type RawValue } from '../types';
import { parsePolicyDocument } from '../iam/policy';
import { safeJsonParse } from '../limits';
import { statedRegionOf } from './arn';

type CloudTrailFacts = z.infer<typeof CloudTrailFactsSchema>;
type PlainObject = { [key: string]: RawValue };

const isObject = (v: RawValue | undefined): v is PlainObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !isUnknown(v) && !isRedacted(v);

interface Ctx {
  raw: RawResource;
  /** Addresses of every raw resource, by address. */
  byAddress: ReadonlyMap<string, RawResource>;
  warnings: string[];
}

const warn = (ctx: Ctx, message: string): void => void ctx.warnings.push(message);

/** Boolean attribute: default when absent or null; `'unknown'` for an Unknown sentinel or an unreadable value. */
function triOf(ctx: Ctx, value: RawValue | undefined, name: string, fallback: boolean | 'unknown'): Tri {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  if (isUnknown(value)) return 'unknown';
  warn(ctx, `attribute "${name}" is not a boolean and was treated as unknown`);
  return 'unknown';
}

function readWriteOf(ctx: Ctx, value: RawValue | undefined): ReadWrite {
  if (value === undefined || value === null) return 'All';
  if (value === 'All' || value === 'ReadOnly' || value === 'WriteOnly') return value;
  if (!isUnknown(value)) warn(ctx, `read_write_type "${String(value)}" is not recognised and was treated as unknown`);
  return 'unknown';
}

/** A block list (`event_selector`, `data_resource`, ...) as an array of objects; `'unknown'` when it cannot be read. */
function blocks(ctx: Ctx, value: RawValue | undefined, name: string): PlainObject[] | 'unknown' {
  if (value === undefined || value === null) return [];
  if (isUnknown(value)) return 'unknown';
  if (Array.isArray(value)) {
    const out: PlainObject[] = [];
    for (const item of value) {
      if (isObject(item)) out.push(item);
      else {
        warn(ctx, `block "${name}" has an unreadable entry and was treated as unknown`);
        return 'unknown';
      }
    }
    return out;
  }
  if (isObject(value)) return [value];
  warn(ctx, `block "${name}" is unreadable and was treated as unknown`);
  return 'unknown';
}

/** A list of strings; `'unknown'` when the list or any entry is Unknown or not a string. */
function strings(value: RawValue | undefined): string[] | 'unknown' {
  if (value === undefined || value === null) return [];
  if (isUnknown(value)) return 'unknown';
  if (!Array.isArray(value)) return typeof value === 'string' ? [value] : 'unknown';
  const out: string[] = [];
  for (const v of value) {
    if (typeof v !== 'string') return 'unknown';
    out.push(v);
  }
  return out;
}

const DATA_TYPES: Readonly<Record<string, DataSelector['type']>> = {
  'AWS::S3::Object': 'S3',
  'AWS::Lambda::Function': 'Lambda',
  'AWS::DynamoDB::Table': 'DynamoDB',
  'AWS::Bedrock::AgentAlias': 'BedrockAgentAlias',
};
const ALL_DATA_TYPES: readonly DataSelector['type'][] = ['S3', 'Lambda', 'DynamoDB', 'BedrockAgentAlias'];

/** `arn:aws:s3` (the provider's spelling for all buckets) and the bare `arn:aws:s3:::` mean all buckets. */
const ALL_VALUE = /^arn:aws[a-z-]*:(s3|lambda|dynamodb)(:::?)?$/;

function scopeOf(values: string[] | 'unknown'): DataSelector['scope'] {
  if (values === 'unknown' || values.length === 0) return 'unknown';
  if (values.some((v) => ALL_VALUE.test(v))) return 'all';
  return { prefixes: [...new Set(values)].sort(compareStrings) };
}

// --- CloudTrail ------------------------------------------------------------------------------

type Management = CloudTrailFacts['management'];

function mergeReadWrite(values: ReadWrite[]): ReadWrite {
  if (values.includes('unknown')) return 'unknown';
  if (values.includes('All') || (values.includes('ReadOnly') && values.includes('WriteOnly'))) return 'All';
  return values[0] ?? 'All';
}

function classicSelectors(ctx: Ctx, selectors: PlainObject[]): { management: Management; data: DataSelector[] | 'unknown' } {
  const managed: Array<{ included: Tri; readWrite: ReadWrite }> = [];
  const data: DataSelector[] = [];
  let dataUnknown = false;
  for (const s of selectors) {
    const readWrite = readWriteOf(ctx, s['read_write_type']);
    const included = triOf(ctx, s['include_management_events'], 'include_management_events', true);
    managed.push({ included, readWrite });
    const resources = blocks(ctx, s['data_resource'], 'data_resource');
    if (resources === 'unknown') {
      dataUnknown = true;
      continue;
    }
    for (const r of resources) {
      const type = typeof r['type'] === 'string' ? DATA_TYPES[r['type']] : undefined;
      if (typeof r['type'] !== 'string') {
        dataUnknown = true;
        continue;
      }
      if (type === undefined) continue; // another data event type: irrelevant to the mapping rows
      data.push({ type, scope: scopeOf(strings(r['values'])), readWrite, evaluable: true });
    }
  }
  const covering = managed.filter((m) => m.included !== false);
  let management: Management;
  if (covering.length === 0) management = { included: false, readWrite: 'All', evaluable: true };
  else if (covering.some((m) => m.included === 'unknown')) management = { included: 'unknown', readWrite: 'unknown', evaluable: true };
  else management = { included: true, readWrite: mergeReadWrite(covering.map((m) => m.readWrite)), evaluable: true };
  return { management, data: dataUnknown ? 'unknown' : data };
}

interface FieldTest {
  field: string;
  equals?: string[] | 'unknown';
  startsWith?: string[] | 'unknown';
  other: boolean;
}

function fieldTests(ctx: Ctx, selector: PlainObject): FieldTest[] | 'unknown' {
  const list = blocks(ctx, selector['field_selector'], 'field_selector');
  if (list === 'unknown') return 'unknown';
  return list.map((f): FieldTest => {
    const test: FieldTest = { field: typeof f['field'] === 'string' ? f['field'] : '', equals: strings(f['equals']), other: false };
    if (f['starts_with'] !== undefined) test.startsWith = strings(f['starts_with']);
    test.other = ['ends_with', 'not_equals', 'not_starts_with', 'not_ends_with'].some((k) => f[k] !== undefined && !(Array.isArray(f[k]) && (f[k] as RawValue[]).length === 0));
    return test;
  });
}

function advancedSelectors(ctx: Ctx, selectors: PlainObject[]): { management: Management; data: DataSelector[] | 'unknown' } {
  const mgmt: Array<{ readWrite: ReadWrite; evaluable: boolean }> = [];
  const data: DataSelector[] = [];
  let dataUnknown = false;
  let mgmtUnknown = false;
  for (const s of selectors) {
    const tests = fieldTests(ctx, s);
    if (tests === 'unknown') {
      dataUnknown = true;
      mgmtUnknown = true;
      continue;
    }
    const byField = new Map(tests.map((t) => [t.field, t]));
    const category = byField.get('eventCategory');
    const categoryValues = category?.equals;
    let evaluable = !tests.some((t) => t.other);
    for (const t of tests) {
      if (!['eventCategory', 'resources.type', 'resources.ARN', 'readOnly'].includes(t.field)) evaluable = false;
    }
    const readOnly = byField.get('readOnly')?.equals;
    let readWrite: ReadWrite = 'All';
    if (readOnly === 'unknown') readWrite = 'unknown';
    else if (readOnly !== undefined && readOnly.length > 0) {
      const set = new Set(readOnly.map((v) => v.toLowerCase()));
      readWrite = set.has('true') && set.has('false') ? 'All' : set.has('true') ? 'ReadOnly' : set.has('false') ? 'WriteOnly' : 'unknown';
    }
    if (categoryValues === 'unknown' || categoryValues === undefined) {
      dataUnknown = true;
      mgmtUnknown = true;
      continue;
    }
    if (categoryValues.includes('Management')) mgmt.push({ readWrite, evaluable });
    if (categoryValues.includes('Data')) {
      const typeTest = byField.get('resources.type')?.equals;
      const arnTest = byField.get('resources.ARN');
      const types: Array<DataSelector['type']> | 'unknown' =
        typeTest === undefined || typeTest === 'unknown'
          ? typeTest === undefined
            ? [...ALL_DATA_TYPES]
            : 'unknown'
          : typeTest.flatMap((t) => (DATA_TYPES[t] === undefined ? [] : [DATA_TYPES[t] as DataSelector['type']]));
      if (types === 'unknown') {
        dataUnknown = true;
        continue;
      }
      let scope: DataSelector['scope'] = 'all';
      let selectorEvaluable = evaluable;
      if (arnTest !== undefined) {
        const values = [...(arnTest.equals === 'unknown' || arnTest.equals === undefined ? [] : arnTest.equals), ...(Array.isArray(arnTest.startsWith) ? arnTest.startsWith : [])];
        if (arnTest.equals === 'unknown' || arnTest.startsWith === 'unknown') scope = 'unknown';
        else if (values.length === 0) selectorEvaluable = false;
        else scope = scopeOf(values);
      }
      // Without a type test the selector covers every data resource type: it is not a precise statement for any one of them.
      if (typeTest === undefined) selectorEvaluable = false;
      for (const type of types) data.push({ type, scope, readWrite, evaluable: selectorEvaluable });
    }
  }
  let management: Management;
  if (mgmtUnknown) management = { included: 'unknown', readWrite: 'unknown', evaluable: false };
  else if (mgmt.length === 0) management = { included: false, readWrite: 'All', evaluable: true };
  else management = { included: true, readWrite: mergeReadWrite(mgmt.map((m) => m.readWrite)), evaluable: mgmt.every((m) => m.evaluable) };
  return { management, data: dataUnknown ? 'unknown' : data };
}

function cloudTrailFacts(ctx: Ctx): CloudTrailFacts {
  const { raw } = ctx;
  const enabled = triOf(ctx, valueAt(raw, 'enable_logging'), 'enable_logging', true);
  const multiRegion = triOf(ctx, valueAt(raw, 'is_multi_region_trail'), 'is_multi_region_trail', false);
  const organization = triOf(ctx, valueAt(raw, 'is_organization_trail'), 'is_organization_trail', false);
  const globalServiceEvents = triOf(ctx, valueAt(raw, 'include_global_service_events'), 'include_global_service_events', true);
  const classic = blocks(ctx, valueAt(raw, 'event_selector'), 'event_selector');
  const advanced = blocks(ctx, valueAt(raw, 'advanced_event_selector'), 'advanced_event_selector');

  let management: Management;
  let data: DataSelector[] | 'unknown';
  if (classic === 'unknown' || advanced === 'unknown') {
    management = { included: 'unknown', readWrite: 'unknown', evaluable: false };
    data = 'unknown';
  } else if (advanced.length > 0) {
    ({ management, data } = advancedSelectors(ctx, advanced));
  } else if (classic.length > 0) {
    ({ management, data } = classicSelectors(ctx, classic));
  } else {
    // No selector at all: the provider default is management events, read and write.
    management = { included: true, readWrite: 'All', evaluable: true };
    data = [];
  }
  const home = statedRegionOf(raw);
  const facts: CloudTrailFacts = { kind: 'cloudtrail', enabled, multiRegion, organization, globalServiceEvents, management, dataSelectors: data };
  if (home !== undefined) facts.homeRegion = home;
  return facts;
}

// --- Flow logs, GuardDuty, Bedrock, stages ----------------------------------------------------

function addressOfType(ctx: Ctx, addresses: readonly string[], awsType: string): string | undefined {
  return addresses.find((a) => ctx.byAddress.get(a)?.awsType === awsType);
}

function flowLogFacts(ctx: Ctx): LoggingFacts {
  const { raw } = ctx;
  let scope: Extract<LoggingFacts, { kind: 'flow-log' }>['scope'] = 'unknown';
  const vpc = addressOfType(ctx, refsAt(raw, 'vpc_id'), 'aws_vpc');
  const subnet = addressOfType(ctx, refsAt(raw, 'subnet_id'), 'aws_subnet');
  if (vpc !== undefined) scope = { vpc };
  else if (subnet !== undefined) scope = { subnet };
  else if (valueAt(raw, 'eni_id') !== undefined && valueAt(raw, 'eni_id') !== null) scope = 'interface';
  const t = valueAt(raw, 'traffic_type');
  const traffic = t === 'ACCEPT' || t === 'REJECT' || t === 'ALL' ? t : 'unknown';
  if (t !== undefined && t !== null && traffic === 'unknown' && !isUnknown(t)) warn(ctx, `traffic_type "${String(t)}" is not recognised and was treated as unknown`);
  return { kind: 'flow-log', scope, traffic };
}

function stageFacts(stages: readonly RawResource[]): LoggingFacts {
  return {
    kind: 'api-stages',
    stages: stages.map((stage) => {
      const settings = valueAt(stage, 'access_log_settings');
      let accessLog: Tri;
      if (settings === undefined || settings === null) accessLog = false;
      else if (isUnknown(settings)) accessLog = 'unknown';
      else {
        const first = Array.isArray(settings) ? settings[0] : settings;
        if (first === undefined) accessLog = false;
        else if (!isObject(first)) accessLog = 'unknown';
        else {
          const dest = first['destination_arn'];
          accessLog = typeof dest === 'string' && dest.length > 0 ? true : isUnknown(dest) ? 'unknown' : false;
        }
      }
      return { accessLog };
    }),
  };
}

// --- Network placement ------------------------------------------------------------------------

function subnetsOf(raw: RawResource, byAddress: ReadonlyMap<string, RawResource>): string[] {
  const isSubnet = (a: string): boolean => byAddress.get(a)?.awsType === 'aws_subnet';
  switch (raw.awsType) {
    case 'aws_instance':
      return refsAt(raw, 'subnet_id').filter(isSubnet);
    case 'aws_lb':
      return [...refsUnder(raw, 'subnets'), ...refsUnder(raw, 'subnet_mapping')].filter(isSubnet);
    case 'aws_ecs_service':
      return refsUnder(raw, 'network_configuration').filter(isSubnet);
    case 'aws_db_instance': {
      const group = refsAt(raw, 'db_subnet_group_name').map((a) => byAddress.get(a)).find((r) => r?.awsType === 'aws_db_subnet_group');
      return group === undefined ? [] : refsUnder(group, 'subnet_ids').filter(isSubnet);
    }
    default:
      return [];
  }
}

/** Attribute that holds the name a data event selector ARN is compared with. */
const RESOURCE_NAME_ATTRIBUTE: Readonly<Record<string, string>> = {
  aws_s3_bucket: 'bucket',
  aws_lambda_function: 'function_name',
  aws_dynamodb_table: 'name',
};

const PLACED_TYPES: ReadonlySet<string> = new Set(['aws_instance', 'aws_lb', 'aws_ecs_service', 'aws_db_instance']);

function networkOf(raw: RawResource, byAddress: ReadonlyMap<string, RawResource>): NonNullable<ResourceFacts['network']> {
  const subnets = [...new Set(subnetsOf(raw, byAddress))].sort(compareStrings);
  if (subnets.length === 0) return 'unknown';
  const vpcs = new Set<string>();
  let complete = true;
  for (const address of subnets) {
    const subnet = byAddress.get(address);
    const vpc = subnet === undefined ? undefined : refsAt(subnet, 'vpc_id').find((a) => byAddress.get(a)?.awsType === 'aws_vpc');
    if (vpc === undefined) complete = false;
    else vpcs.add(vpc);
  }
  return complete && vpcs.size === 1 ? { vpc: [...vpcs][0] as string, subnets } : { subnets };
}

// --- Alert routes (lantern-traps) ---------------------------------------------------------------

function tagsOf(raw: RawResource): Record<string, string> {
  const out: Record<string, string> = {};
  for (const path of ['tags_all', 'tags']) {
    const v = valueAt(raw, path);
    if (!isObject(v)) continue;
    for (const key of Object.keys(v)) {
      const value = v[key];
      if (typeof value === 'string') Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return out;
}

/** Resources of `awsType` whose attribute `path` references `address`, sorted by address. */
function relatedTo(ctx: Ctx, awsType: string, path: string, address: string): RawResource[] {
  return [...ctx.byAddress.values()]
    .filter((r) => r.awsType === awsType && refsAt(r, path).includes(address))
    .sort((a, b) => compareStrings(a.address, b.address));
}

/** A topic reference at `path`: the plan address of an `aws_sns_topic`, else the literal ARN as written, else `'unknown'`. */
function topicRef(ctx: Ctx, raw: RawResource, path: string): string {
  const address = refsAt(raw, path).find((a) => ctx.byAddress.get(a)?.awsType === 'aws_sns_topic');
  if (address !== undefined) return address;
  const value = valueAt(raw, path);
  return typeof value === 'string' && value.length > 0 ? value : 'unknown';
}

function eventRuleFacts(ctx: Ctx): LoggingFacts {
  const { raw } = ctx;
  const stateValue = valueAt(raw, 'state');
  let state: Extract<LoggingFacts, { kind: 'event-rule' }>['state'] = 'ENABLED';
  if (stateValue === undefined || stateValue === null) {
    // The provider default: `state` is ENABLED unless `is_enabled` is a known false.
    const legacy = triOf(ctx, valueAt(raw, 'is_enabled'), 'is_enabled', true);
    state = legacy === 'unknown' ? 'unknown' : legacy ? 'ENABLED' : 'DISABLED';
  } else if (stateValue === 'ENABLED' || stateValue === 'DISABLED' || stateValue === 'ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS') {
    state = stateValue;
  } else {
    if (!isUnknown(stateValue)) warn(ctx, `state "${String(stateValue)}" is not recognised and was treated as unknown`);
    state = 'unknown';
  }

  const patternValue = valueAt(raw, 'event_pattern');
  let pattern: Extract<LoggingFacts, { kind: 'event-rule' }>['pattern'] = {};
  if (patternValue === undefined || patternValue === null) pattern = {};
  else if (typeof patternValue === 'string') {
    const parsed = safeJsonParse(patternValue);
    if (parsed.ok && typeof parsed.value === 'object' && parsed.value !== null && !Array.isArray(parsed.value)) pattern = parsed.value as Record<string, unknown>;
    else {
      warn(ctx, 'event_pattern is not a JSON object and was treated as unknown');
      pattern = 'unknown';
    }
  } else {
    if (!isUnknown(patternValue)) warn(ctx, 'event_pattern is unreadable and was treated as unknown');
    pattern = 'unknown';
  }

  const bus = valueAt(raw, 'event_bus_name');
  const targets = relatedTo(ctx, 'aws_cloudwatch_event_target', 'rule', raw.address).map((t) => ({ topic: topicRef(ctx, t, 'arn') }));
  const nameValue = valueAt(raw, 'name');
  return {
    kind: 'event-rule',
    ...(typeof nameValue === 'string' && nameValue.length > 0 ? { name: nameValue } : {}),
    state,
    pattern,
    bus: bus === undefined || bus === null || bus === 'default' ? 'default' : 'other',
    tags: tagsOf(raw),
    targets,
  };
}

function snsTopicFacts(ctx: Ctx): LoggingFacts {
  const { raw } = ctx;
  const subscriptions = relatedTo(ctx, 'aws_sns_topic_subscription', 'topic_arn', raw.address);
  return { kind: 'sns-topic', tags: tagsOf(raw), subscribers: subscriptions.length };
}

const SOURCE_ARN_OPERATORS = new Set(['arnequals', 'arnlike', 'stringequals', 'stringlike']);

function snsTopicPolicyFacts(ctx: Ctx): LoggingFacts {
  const { raw } = ctx;
  const topic = topicRef(ctx, raw, 'arn');
  const value = valueAt(raw, 'policy');
  const unknown: LoggingFacts = { kind: 'sns-topic-policy', topic, allowsEventsFrom: 'unknown' };
  if (value === undefined || value === null || isUnknown(value) || isRedacted(value)) return unknown;
  const parsed = parsePolicyDocument(value, raw.source, 'mapper', 'policy');
  if (parsed.errors.length > 0 || parsed.unknownPolicy === true) {
    warn(ctx, 'policy is not readable and was treated as unknown');
    return unknown;
  }
  const from = new Set<string>();
  for (const s of parsed.statements) {
    if (s.effect !== 'Allow' || s.notAction || s.notPrincipal) continue;
    const toEvents = (s.principals ?? []).some((p) => p.type === 'Service' && p.values.some((v) => v.toLowerCase() === 'events.amazonaws.com'));
    if (!toEvents || !s.actions.some((a) => a === '*' || /^sns:(publish|\*)$/i.test(a))) continue;
    const sourceArns = s.conditions.filter((c) => c.key.toLowerCase() === 'aws:sourcearn' && SOURCE_ARN_OPERATORS.has(c.operator.toLowerCase()));
    if (s.conditions.length === 0) from.add('*');
    else if (sourceArns.length === 0) return unknown;
    else for (const c of sourceArns) for (const v of c.values) from.add(v);
  }
  return { kind: 'sns-topic-policy', topic, allowsEventsFrom: [...from].sort(compareStrings) };
}

// --- Entry point ------------------------------------------------------------------------------

export interface LoggingFactsResult {
  /** Undefined when there is nothing to record. */
  facts: ResourceFacts | undefined;
  /** One message per resource when an attribute could not be read. */
  warnings: string[];
}

/**
 * Facts of one node resource. `byAddress` holds every raw resource of the input (the references of
 * a resource are resolved against it); `stages` are the `aws_api_gateway_stage` satellites of a REST API.
 */
export function loggingFactsOf(
  raw: RawResource,
  byAddress: ReadonlyMap<string, RawResource>,
  stages: readonly RawResource[] = [],
): LoggingFactsResult {
  const ctx: Ctx = { raw, byAddress, warnings: [] };
  const facts: ResourceFacts = {};
  const region = statedRegionOf(raw);
  if (region !== undefined) facts.region = region;
  const nameAttribute = RESOURCE_NAME_ATTRIBUTE[raw.awsType];
  if (nameAttribute !== undefined) {
    const name = valueAt(raw, nameAttribute);
    if (typeof name === 'string' && name.length > 0) facts.resourceName = name;
  }
  if (PLACED_TYPES.has(raw.awsType)) facts.network = networkOf(raw, byAddress);
  switch (raw.awsType) {
    case 'aws_cloudtrail':
      facts.logging = cloudTrailFacts(ctx);
      break;
    case 'aws_flow_log':
      facts.logging = flowLogFacts(ctx);
      break;
    case 'aws_guardduty_detector':
      facts.logging = { kind: 'guardduty', enabled: triOf(ctx, valueAt(raw, 'enable'), 'enable', true) };
      break;
    case 'aws_bedrock_model_invocation_logging_configuration':
      facts.logging = { kind: 'bedrock-invocation', enabled: true };
      break;
    case 'aws_cloudwatch_event_rule':
      facts.logging = eventRuleFacts(ctx);
      break;
    case 'aws_sns_topic':
      facts.logging = snsTopicFacts(ctx);
      break;
    case 'aws_sns_topic_policy':
      facts.logging = snsTopicPolicyFacts(ctx);
      break;
    case 'aws_api_gateway_rest_api':
      if (stages.length > 0) facts.logging = stageFacts(stages);
      break;
    default:
      break;
  }
  const warnings = ctx.warnings.length === 0 ? [] : [`${raw.address}: ${[...new Set(ctx.warnings)].join('; ')}`];
  return { facts: Object.keys(facts).length === 0 ? undefined : facts, warnings };
}
