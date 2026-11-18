/**
 * Shared helpers of the CloudTrail visibility generators: the trails of the plan with their facts, the
 * selector a data event fix adds (classic or advanced), a new trail, and the check that an edit really makes
 * the step `true` (through the same evaluator the analysis uses).
 *
 * No Node-only APIs.
 */
import { compareStrings } from '../../../graph/ids';
import type { CloudTrailFacts, DataSelector, ResourceFacts } from '../../../detection/facts-types';
import { cloudtrailData, cloudtrailManagement, type DataEvent, type Direction, type ManagementEvent } from '../../../detection/cloudtrail';
import { loggingFactsOf } from '../../../parsers/aws/logging-facts';
import type { RawResource, RawValue } from '../../../parsers/types';
import { applyOps } from '../../apply';
import type { RemediationContext } from '../../context';
import type { ParameterSpec } from '../../parameters';
import type { HclBlock, Op } from '../../types';

export interface TrailInfo {
  raw: RawResource;
  facts: CloudTrailFacts;
}

/** The facts the mapper would record for a raw resource of the plan. */
export function factsOf(ctx: RemediationContext, raw: RawResource): ResourceFacts | undefined {
  return loggingFactsOf(raw, ctx.resources).facts;
}

/** The trails of the plan, sorted by address, with their logging facts. */
export function existingTrails(ctx: RemediationContext): TrailInfo[] {
  const out: TrailInfo[] = [];
  for (const raw of ctx.raw) {
    if (raw.awsType !== 'aws_cloudtrail') continue;
    const logging = factsOf(ctx, raw)?.logging;
    if (logging?.kind === 'cloudtrail') out.push({ raw, facts: logging });
  }
  return out.sort((a, b) => compareStrings(a.raw.address, b.raw.address));
}

/** The facts of a trail raw after the ops (only ops that target that trail). */
export function patchedTrail(ctx: RemediationContext, raw: RawResource, ops: readonly Op[]): CloudTrailFacts | undefined {
  const patched = applyOps([raw], ops)[0];
  if (patched === undefined) return undefined;
  const logging = loggingFactsOf(patched, ctx.resources).facts?.logging;
  return logging?.kind === 'cloudtrail' ? logging : undefined;
}

/** True when this one trail, with the facts given, records the data event. */
export const recordsData = (facts: CloudTrailFacts | undefined, event: DataEvent): boolean =>
  facts !== undefined && cloudtrailData([{ address: 'visibility-check', facts }], event).logged === true;

export const recordsManagement = (facts: CloudTrailFacts | undefined, event: ManagementEvent): boolean =>
  facts !== undefined && cloudtrailManagement([{ address: 'visibility-check', facts }], event).logged === true;

/** A trail the fix may edit: not an organization trail, logging known, selectors readable. */
export const editable = (f: CloudTrailFacts): boolean => f.organization === false && f.enabled !== 'unknown' && f.multiRegion !== 'unknown' && f.globalServiceEvents !== 'unknown';

export const TRAIL_BUCKET_PARAM: ParameterSpec = {
  name: 's3_bucket_name',
  label: 'Log bucket',
  description: 'Name of the S3 bucket that receives the trail logs (it must already allow CloudTrail to write to it).',
  placeholder: '<TRAIL_BUCKET>',
  kind: 's3-bucket-name',
  required: true,
};

/** Direction of the silent edges of a step: both kinds on one pair need a selector for both. */
export function directionOf(kinds: readonly string[]): Direction {
  const read = kinds.includes('read');
  const write = kinds.includes('write');
  return read && write ? 'either' : read ? 'read' : write ? 'write' : 'either';
}

export const RESOURCE_TYPE_OF: Readonly<Record<'S3' | 'Lambda' | 'DynamoDB', string>> = {
  S3: 'AWS::S3::Object',
  Lambda: 'AWS::Lambda::Function',
  DynamoDB: 'AWS::DynamoDB::Table',
};

export interface SelectorChoice {
  /** Attribute of the trail the item is added to. */
  path: 'event_selector' | 'advanced_event_selector';
  value: RawValue;
  block: HclBlock;
  /** The facts this selector adds, for the check. */
  describes: DataSelector;
}

/**
 * The selector that records one data event type for one resource. A trail that already uses advanced selectors gets an
 * advanced one (the provider refuses both kinds on one trail); otherwise a classic one that keeps the trail's
 * management event setting as it is.
 */
export function dataSelector(args: {
  advanced: boolean;
  type: 'S3' | 'Lambda' | 'DynamoDB';
  arn: string;
  direction: Direction;
  managementIncluded: boolean;
  label: string;
}): SelectorChoice {
  const typeName = RESOURCE_TYPE_OF[args.type];
  const readWrite = args.type === 'S3' ? (args.direction === 'read' ? 'ReadOnly' : args.direction === 'write' ? 'WriteOnly' : 'All') : 'All';
  const describes: DataSelector = { type: args.type, scope: { prefixes: [args.arn] }, readWrite, evaluable: true };
  if (!args.advanced) {
    const dataResource = { type: typeName, values: [args.arn] };
    return {
      path: 'event_selector',
      value: { read_write_type: readWrite, include_management_events: args.managementIncluded, data_resource: [dataResource] },
      block: {
        name: 'event_selector',
        attributes: [
          { name: 'read_write_type', value: readWrite },
          { name: 'include_management_events', value: args.managementIncluded },
        ],
        children: [{ name: 'data_resource', attributes: [{ name: 'type', value: typeName }, { name: 'values', value: [args.arn] }], children: [] }],
      },
      describes,
    };
  }
  const fields: Array<{ field: string; key: 'equals' | 'starts_with'; values: string[] }> = [
    { field: 'eventCategory', key: 'equals', values: ['Data'] },
    { field: 'resources.type', key: 'equals', values: [typeName] },
    { field: 'resources.ARN', key: args.type === 'S3' ? 'starts_with' : 'equals', values: [args.arn] },
  ];
  if (args.type === 'S3' && readWrite !== 'All') fields.push({ field: 'readOnly', key: 'equals', values: [readWrite === 'ReadOnly' ? 'true' : 'false'] });
  return {
    path: 'advanced_event_selector',
    value: { name: args.label, field_selector: fields.map((f) => ({ field: f.field, [f.key]: f.values })) },
    block: {
      name: 'advanced_event_selector',
      attributes: [{ name: 'name', value: args.label }],
      children: fields.map((f) => ({ name: 'field_selector', attributes: [{ name: 'field', value: f.field }, { name: f.key, value: f.values }], children: [] })),
    },
    describes,
  };
}

/** Ops adding an item to a block list of a resource: `add-item` on an existing list, else `set` of a new one. */
export function addListItem(raw: RawResource, path: string, value: RawValue): Op {
  return Array.isArray(raw.attributes[path]) ? { op: 'add-item', address: raw.address, path, value } : { op: 'set', address: raw.address, path, value: [value] };
}

/** An unused address `aws_cloudtrail.<name>` for a new trail. */
export function newTrailAddress(ctx: RemediationContext): { address: string; name: string } {
  let name = 'visibility_trail';
  for (let i = 2; ctx.resources.has(`aws_cloudtrail.${name}`); i++) name = `visibility_trail_${i}`;
  return { address: `aws_cloudtrail.${name}`, name };
}
