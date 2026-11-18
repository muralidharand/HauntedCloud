/**
 * trail-data-events-s3 / -lambda / -dynamodb: add a CloudTrail data event selector for the resource a silent step
 * reads, writes or invokes. The edit goes to an existing trail (enabling it when it is disabled), or a new trail when
 * the plan has none that can be edited. A candidate is offered only when the evaluator says the step is recorded after
 * the edit. It records the step: it does not alert anyone and does not stop it.
 */
import { mappingRowFor } from '../../../detection/mappings';
import type { DataEvent } from '../../../detection/cloudtrail';
import { resolveArn } from '../../../parsers/aws/arn';
import { loggingFactsOf } from '../../../parsers/aws/logging-facts';
import type { RawResource } from '../../../parsers/types';
import { addressOf } from '../../context';
import type { Op, TextPlan } from '../../types';
import type { VisibilityCandidate, VisibilityGenerator, VisibilityGeneratorId, VisibilityTarget } from './types';
import {
  MANAGEMENT_SELECTOR,
  TRAIL_BUCKET_PARAM,
  addListItems,
  dataSelector,
  directionOf,
  editable,
  existingTrails,
  factsOf,
  hasClassicSelectors,
  keepsManagement,
  newTrailAddress,
  patchedTrail,
  recordsData,
} from './trails';

interface Config {
  id: VisibilityGeneratorId;
  type: 'S3' | 'Lambda' | 'DynamoDB';
  awsType: string;
  rowId: string;
  noun: string;
  change: string;
  what(kinds: readonly string[]): string;
}

export function dataEventsGenerator(config: Config): VisibilityGenerator {
  return {
    id: config.id,
    resourceTypes: ['aws_cloudtrail'],
    change: config.change,
    propose(ctx, target: VisibilityTarget): VisibilityCandidate[] {
      const edges = target.edges.filter((e) => mappingRowFor(e, target.from, target.to)?.id === config.rowId);
      const raw = ctx.resources.get(addressOf(target.to.id));
      if (edges.length === 0 || raw === undefined || raw.awsType !== config.awsType) return [];
      const facts = factsOf(ctx, raw);
      const name = facts?.resourceName;
      if (name === undefined) return [];
      const arn = config.type === 'S3' ? `arn:aws:s3:::${name}/` : resolveArn(raw, ctx.arnContext)?.arn;
      if (arn === undefined) return [];
      const kinds = edges.map((e) => e.kind);
      const direction = config.type === 'S3' ? directionOf(kinds) : 'either';
      const events: DataEvent[] =
        config.type === 'S3' && direction === 'either'
          ? [
              { type: 'S3', name, direction: 'read', region: facts?.region },
              { type: 'S3', name, direction: 'write', region: facts?.region },
            ]
          : [{ type: config.type, name, direction: config.type === 'S3' ? direction : 'either', region: facts?.region }];
      const label = `Log ${config.noun} for ${name}`;
      const summaryFor = (where: string): string =>
        `${where}: record ${config.what(kinds)} in CloudTrail. This records the step; it does not alert anyone and does not stop it.`;
      const out: VisibilityCandidate[] = [];

      for (const trail of existingTrails(ctx)) {
        if (!editable(trail.facts) || trail.facts.dataSelectors === 'unknown') continue;
        const advanced = Array.isArray(trail.raw.attributes.advanced_event_selector) && trail.raw.attributes.advanced_event_selector.length > 0;
        if (!advanced && trail.facts.management.included === 'unknown') continue;
        const selector = dataSelector({ advanced, type: config.type, arn, direction, label });
        // The first classic selector replaces the trail's default (management events, read and write): keep it.
        const keepDefault = !advanced && !hasClassicSelectors(trail.raw);
        const ops: Op[] = [];
        const textPlan: TextPlan[] = [];
        if (trail.facts.enabled === false) {
          ops.push({ op: 'set', address: trail.raw.address, path: 'enable_logging', value: true });
          textPlan.push({ kind: 'set-attribute', address: trail.raw.address, attribute: 'enable_logging', from: 'false', to: { ref: 'true' } });
        }
        ops.push(...addListItems(trail.raw, selector.path, keepDefault ? [MANAGEMENT_SELECTOR.value, selector.value] : [selector.value]));
        if (keepDefault) textPlan.push({ kind: 'insert-block', address: trail.raw.address, block: MANAGEMENT_SELECTOR.block });
        textPlan.push({ kind: 'insert-block', address: trail.raw.address, block: selector.block });
        const patched = patchedTrail(ctx, trail.raw, ops);
        if (!events.every((event) => recordsData(patched, event)) || !keepsManagement(trail.facts, patched)) continue;
        const address = trail.raw.address;
        out.push({
          generator: config.id,
          tier: trail.facts.enabled === false ? 2 : 1,
          newResources: 0,
          draft: { site: [config.id, address, name], target: address, rule: 'visibility', parameters: [], build: () => ({ ops, textPlan, summary: summaryFor(`In ${address}${trail.facts.enabled === false ? ' (turn logging on)' : ''}`) }) },
        });
      }

      // A new trail: the plan has no log bucket the engine may choose, so the bucket is a parameter.
      const created = newTrailAddress(ctx);
      out.push({
        generator: config.id,
        tier: 3,
        newResources: 1,
        draft: {
          site: [config.id, created.address, name],
          target: created.address,
          rule: 'visibility',
          parameters: [TRAIL_BUCKET_PARAM],
          build(values) {
            const bucket = String(values[TRAIL_BUCKET_PARAM.name]);
            const selector = dataSelector({ advanced: false, type: config.type, arn, direction, label });
            const resource: RawResource = {
              address: created.address,
              awsType: 'aws_cloudtrail',
              attributes: { name: created.name, s3_bucket_name: bucket, is_multi_region_trail: true, include_global_service_events: true, enable_logging: true, [selector.path]: [selector.value] },
              refs: {},
              source: raw.source,
              ...(raw.providerRegion === undefined ? {} : { providerRegion: raw.providerRegion }),
            };
            return {
              ops: [{ op: 'add-resource', resource }],
              textPlan: [
                {
                  kind: 'append-block',
                  afterAddress: raw.address,
                  resourceType: 'aws_cloudtrail',
                  name: created.name,
                  attributes: [
                    { name: 'name', value: created.name },
                    { name: 's3_bucket_name', value: bucket },
                    { name: 'is_multi_region_trail', value: true },
                    { name: 'include_global_service_events', value: true },
                  ],
                  blocks: [selector.block],
                },
              ],
              summary: summaryFor(`New multi-region trail ${created.address} (the log bucket must already allow CloudTrail to write to it)`),
            };
          },
        },
      });
      // Keep only when the evaluator agrees (a new multi-region trail with this selector records the events).
      return out.filter((c) => {
        if (c.tier !== 3) return true;
        const built = c.draft.build({ [TRAIL_BUCKET_PARAM.name]: 'example-trail-bucket' });
        const op = built.ops[0];
        if (op?.op !== 'add-resource') return false;
        const logging = loggingFactsOf(op.resource, ctx.resources).facts?.logging;
        return logging?.kind === 'cloudtrail' && events.every((event) => recordsData(logging, event));
      });
    },
  };
}
